/** Activation owns recovery, worker termination and push receipts after interrupted handoffs. */
import { barrier, candidateBuild, cleanup, command, crashableWorker, fileGate, holdWorker, installed, replayDroppingWorker, request, svg, until } from "./activation-fixture.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { cp, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { expect, it, vi } from "vitest";
import { PROTOCOL, readCurrent, readJson, readStatus, writeCurrent, type PushRequest, type PushResponse } from "../../src/live/live-folder.js";
import { pushDeck } from "../../src/live/push.js";
import { packDeck } from "../../src/pack/pack-deck.js";
import { ownDeadlines } from "./owned-deadlines.js";

it.each(["failure", "missing"] as const)("retains native termination ownership after %s cleanup times out, across successor output and repeated shutdown", async path => {
  const p = await installed(async worker => {
    if (path !== "failure") return;
    await writeFile(worker, `
      import { parentPort as failurePort } from 'node:worker_threads';
      failurePort.on('message', message => {
        if(message.type==='event' && message.method==='deviceConnected') {
          failurePort.postMessage({type:'failed',reason:'SENTINEL_ACCEPTED_FAILURE'});
          failurePort.postMessage({type:'command',id:900002,method:'setKeyImage',args:['owned-key','obsolete-failed-picture']});
        }
      });
      ${await readFile(worker, "utf8")}`);
  });
  const accepted = await readStatus(p.config.folder);
  expect(accepted?.id).toBe(p.oldId);
  expect(accepted?.state).toBe("running");
  expect(accepted?.protocol).toBe(PROTOCOL);
  const result = barrier();
  const disposed = barrier();
  let resultSettled = false;
  let nativeCode: number | undefined;
  const invocations: Worker[] = [];
  // eslint-disable-next-line @typescript-eslint/unbound-method -- The real native termination retains each worker's receiver through call().
  const nativeTerminate = Worker.prototype.terminate;
  const terminationSpy = vi.spyOn(Worker.prototype, "terminate").mockImplementation(function(this: Worker) {
    invocations.push(this);
    const nativeResult = nativeTerminate.call(this);
    if (this !== invocations[0]) return nativeResult;
    // Actual disposal is observed separately; only the result seen by the
    // lifecycle owner is held, so thread exit cannot be mistaken for joining.
    return nativeResult.then(async code => {
      nativeCode = code;
      disposed.release();
      await result.ready;
      resultSettled = true;
      return code;
    });
  });
  const nativeSetTimeout = globalThis.setTimeout;
  const nativeClearTimeout = globalThis.clearTimeout;
  let clock = 0;
  const deadlines = new Map<ReturnType<typeof setTimeout>, { readonly due: number; readonly fire: () => void }>();
  const maintenance = new Map<ReturnType<typeof setTimeout>, { readonly due: number; readonly fire: () => void }>();
  const timerSpy = vi.spyOn(globalThis, "setTimeout").mockImplementation((fire, ms, ...args) => {
    const timer = nativeSetTimeout(fire, ms, ...args);
    if (invocations.length > 0 && ms === 10_000) {
      deadlines.set(timer, { due: clock + ms, fire: () => { fire(...args); } });
    }
    if (path === "missing" && ms === 5_000) maintenance.set(timer, { due: clock + ms, fire: () => { fire(...args); } });
    return timer;
  });
  const clearSpy = vi.spyOn(globalThis, "clearTimeout").mockImplementation(timer => {
    if (typeof timer === "object") { deadlines.delete(timer); maintenance.delete(timer); }
    nativeClearTimeout(timer);
  });
  /** Deliver due lifecycle and watcher callbacks in clock order, preserving their native durations and callbacks. */
  const advance = (ms: number): void => {
    const end = clock + ms;
    for (;;) {
      const next = [...maintenance, ...deadlines].sort((a, b) => a[1].due - b[1].due)[0];
      if (next === undefined || next[1].due > end) break;
      const [timer, deadline] = next;
      clock = deadline.due;
      deadlines.delete(timer); maintenance.delete(timer);
      nativeClearTimeout(timer);
      deadline.fire();
    }
    clock = end;
  };
  cleanup.push(async () => {
    result.release();
    for (const timer of [...deadlines.keys(), ...maintenance.keys()]) nativeClearTimeout(timer);
    deadlines.clear(); maintenance.clear();
    timerSpy.mockRestore(); clearSpy.mockRestore();
    await p.shell.stop();
    terminationSpy.mockRestore();
  });
  const moved = join(p.root, "retired-live");
  if (path === "failure") p.events.deviceConnected();
  else await rename(p.config.folder, moved);
  await disposed.ready;
  expect(invocations[0]?.threadId).toBe(-1);
  expect(nativeCode).toBeDefined();
  expect(resultSettled).toBe(false);
  expect(invocations.filter(worker => worker === invocations[0])).toHaveLength(1);
  await until(() => { expect(deadlines.size).toBe(1); });
  advance(9_999);
  expect(p.logs.some(line => line.includes("did not terminate within 10 seconds"))).toBe(false);
  advance(1);
  await until(() => { expect(p.logs.some(line => line.includes("did not terminate within 10 seconds"))).toBe(true); });
  if (path === "failure") {
    expect((await readStatus(p.config.folder))?.state).toBe("refused");
    expect((await readStatus(p.config.folder))?.reason).toContain("SENTINEL_ACCEPTED_FAILURE");
    expect(p.images.some(output => output.image === "obsolete-failed-picture")).toBe(false);
  } else {
    await rename(moved, p.config.folder);
    // Rebind through the existing five-second watcher retry before a short
    // CLI request; folder recovery must not be mistaken for join ownership.
    advance(5_000);
  }
  // A successor can progress while the retired predecessor's native result
  // is still outstanding. Its I/O must not erase that cleanup obligation.
  const counter = join(p.root, "src/keys/counter.tsx");
  await writeFile(counter, (await readFile(counter, "utf8")).replace("String(taps)", '"SUCCESSOR"+String(taps)'));
  expect((await command(p.root, ["push", p.module, "--out", p.out])).code).toBe(0);
  expect(svg(p.images.at(-1)?.image)).toContain(">SUCCESSOR0<");
  p.events.keyDown(p.slot.slot); p.events.keyUp(p.slot.slot);
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain(">SUCCESSOR1<"); });
  const successor = await readStatus(p.config.folder);
  expect(successor?.protocol).toBe(PROTOCOL);
  expect(successor?.id).not.toBe(p.oldId);
  // Cross the serialized queue before checking the original predecessor's
  // held result; shutdown may also terminate other workers independently.
  expect((await command(p.root, ["push", p.module, "--out", p.out])).code).toBe(0);
  expect(deadlines.size).toBe(0);
  let outcome = "pending";
  let shutdownError: unknown;
  const stopping = p.shell.stop().then(
    () => { outcome = "fulfilled"; },
    (error: unknown) => { outcome = "rejected"; shutdownError = error; },
  );
  await until(() => { expect(outcome !== "pending" || deadlines.size > 0).toBe(true); });
  const diagnostics = JSON.stringify({ outcome, deadlines: deadlines.size, clock, resultSettled, nativeCode, nativeThread: invocations[0]?.threadId, nativeCalls: invocations.filter(worker => worker === invocations[0]).length, logs: p.logs });
  expect(outcome, diagnostics).toBe("pending");
  expect(deadlines.size, diagnostics).toBe(1);
  expect(invocations.filter(worker => worker === invocations[0]), diagnostics).toHaveLength(1);
  advance(9_999);
  expect(outcome).toBe("pending");
  expect(resultSettled).toBe(false);
  advance(1);
  await stopping;
  expect(outcome).toBe("rejected");
  expect(shutdownError).toBeInstanceOf(AggregateError);
  if (!(shutdownError instanceof AggregateError)) throw new Error("Unsettled cleanup must be reported as incomplete shutdown.");
  expect(shutdownError.errors.map(String)).toEqual(["Error: The retired deck worker did not terminate within 10 seconds."]);
  expect(invocations.filter(worker => worker === invocations[0])).toHaveLength(1);
  const beforeRelease = [...p.images];
  const logsBeforeRelease = [...p.logs];
  const statusBeforeRelease = await readStatus(p.config.folder);
  result.release();
  await p.shell.stop();
  expect(resultSettled).toBe(true);
  expect(deadlines.size).toBe(0);
  expect(invocations.filter(worker => worker === invocations[0])).toHaveLength(1);
  expect(invocations.every(worker => worker.threadId === -1)).toBe(true);
  expect(p.images).toEqual(beforeRelease);
  expect(await readStatus(p.config.folder)).toEqual(statusBeforeRelease);
  await p.shell.stop();
  expect(p.logs).toEqual(logsBeforeRelease);
  expect(invocations.filter(worker => worker === invocations[0])).toHaveLength(1);
}, 30_000);

it("reconfirms a transient invalid profile before accepting a later hidden-profile push", async () => {
  const p = await installed();
  const prior = await readStatus(p.config.folder);
  const entered = barrier();
  const releaseRead = barrier();
  const rechecked = barrier();
  let held = false;
  cleanup.push(() => { releaseRead.release(); return Promise.resolve(); });
  fileGate.beforeRead = async path => {
    if (String(path) !== join(p.config.folder, "current")) return;
    if (!held) {
      held = true;
      entered.release();
      await releaseRead.ready;
    } else rechecked.release();
  };
  await writeFile(join(p.config.folder, "scan-trigger"), "sentinel");
  await entered.ready;
  // The held scan has passed fault handling. Both appearances arrive before
  // the next queued scan can inspect the fault, independently of app timing.
  p.events.slotAppeared({ ...p.slot, pageIndex: undefined });
  p.events.slotAppeared({ ...p.slot });
  releaseRead.release();
  await rechecked.ready;
  const reconfirmed = await readStatus(p.config.folder);
  expect(reconfirmed?.state).toBe("running");
  expect(reconfirmed?.id).toBe(p.oldId);
  p.events.slotDisappeared(p.slot.slot);
  const counter = join(p.root, "src/keys/counter.tsx");
  await writeFile(counter, (await readFile(counter, "utf8")).replace("String(taps)", '"RECONFIRMED"'));
  const result = await command(p.root, ["push", p.module, "--out", p.out]);
  const status = await readStatus(p.config.folder);
  expect(result.code, JSON.stringify({ result, status, logs: p.logs })).toBe(0);
  expect((reconfirmed?.at ?? "") > (prior?.at ?? "")).toBe(true);
  expect(status?.state).toBe("running");
  expect(status?.id).not.toBe(p.oldId);
  p.events.slotAppeared(p.slot);
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain("RECONFIRMED"); });
}, 30_000);

it.each([
  ["mounted", "before rollback"], ["mounted", "after refusal"],
  ["replayed", "before rollback"], ["replayed", "after refusal"],
  ["status", "before rollback"], ["status", "after refusal"],
] as const)("reconfirms the accepted profile after a staged %s fault with compatible evidence returning %s", async (phase, recovery) => {
  const p = await installed();
  const prior = await readStatus(p.config.folder);
  const counter = join(p.root, "src/keys/counter.tsx");
  let attemptedId = p.oldId;
  const held = barrier();
  const releaseAttempt = barrier();
  const releaseRecovery = barrier();
  const gate = join(p.root, "release-staged-fault");
  cleanup.push(async () => { releaseAttempt.release(); releaseRecovery.release(); await writeFile(gate, "release"); });
  if (phase !== "status") {
    await writeFile(counter, (await readFile(counter, "utf8")).replace("String(taps)", '"CANDIDATE"'));
    const candidateOut = join(p.root, "candidate");
    expect((await command(p.root, ["pack", p.module, "--out", candidateOut])).code).toBe(0);
    const candidateId = await readCurrent(join(candidateOut, "live"));
    if (candidateId === undefined) throw new Error("Pack must select its build.");
    attemptedId = candidateId;
    await cp(join(candidateOut, "live", candidateId), join(p.config.folder, candidateId), { recursive: true });
    await holdWorker(join(p.config.folder, candidateId, "worker.js"), phase, gate);
    p.onLog(line => { if (line.includes("LIFECYCLE_HELD")) held.release(); });
  }
  let attemptHeld = false;
  let recoveryPreparations = 0;
  fileGate.beforeWrite = async (path, data) => {
    if (!String(path).startsWith(join(p.config.folder, "status.json.")) || typeof data !== "string") return;
    const record = JSON.parse(data) as { id: string; state: string };
    if (record.id !== p.oldId || record.state !== "running") return;
    if (phase === "status" && !attemptHeld) {
      attemptHeld = true;
      held.release();
      await releaseAttempt.ready;
    } else {
      // Recovery is a different acknowledgement. Hold its publication until
      // the CLI has consumed this attempt's sticky refusal, including when
      // the attempted build is the unchanged accepted worker itself.
      recoveryPreparations += 1;
      await releaseRecovery.ready;
    }
  };
  const pushed = command(p.root, ["push", p.module, "--out", p.out, "--timeout", "10"]);
  await held.ready;
  p.events.slotAppeared({ ...p.slot, slot: "invalid-key", coordinates: { row: 0, column: 1 }, pageIndex: undefined });
  if (recovery === "before rollback") p.events.slotDisappeared("invalid-key");
  releaseAttempt.release();
  await writeFile(gate, "release");
  const result = await pushed;
  expect(result.code, JSON.stringify({ result, logs: p.logs })).toBe(1);
  expect(result.stderr).toMatch(/page index.*reinstall/);
  expect(result.stdout).not.toContain("Running deck");
  const refused = await readStatus(p.config.folder);
  expect(refused?.state).toBe("refused");
  expect(refused?.id).toBe(attemptedId);
  expect(await readCurrent(p.config.folder)).toBe(p.oldId);
  if (recovery === "after refusal") {
    const invalidRechecked = barrier();
    fileGate.beforeRead = path => { if (String(path) === join(p.config.folder, "current")) invalidRechecked.release(); return Promise.resolve(); };
    await writeFile(join(p.config.folder, "invalid-scan"), "sentinel");
    await invalidRechecked.ready;
    expect(await readStatus(p.config.folder)).toEqual(refused);
    expect(recoveryPreparations).toBe(0);
    p.events.slotDisappeared("invalid-key");
  }
  releaseRecovery.release();
  // A scan checks profile faults before reading current. Crossing this read
  // proves that the post-refusal compatible cache was considered, without a
  // delay that assumes how quickly workers or filesystem watchers run.
  const rechecked = barrier();
  fileGate.beforeRead = path => { if (String(path) === join(p.config.folder, "current")) rechecked.release(); return Promise.resolve(); };
  await writeFile(join(p.config.folder, "recovery-scan"), "sentinel");
  await rechecked.ready;
  const reconfirmed = await readStatus(p.config.folder);
  if (phase !== "status") expect(p.logs.filter(line => line.includes("LIFECYCLE_HELD"))).toHaveLength(1);
  expect(p.images.some(output => svg(output.image).includes("CANDIDATE"))).toBe(false);
  p.events.keyDown(p.slot.slot); p.events.keyUp(p.slot.slot);
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain(">2<"); });
  p.events.slotDisappeared(p.slot.slot);
  await writeFile(counter, (await readFile(counter, "utf8")).replace('"CANDIDATE"', '"RECOVERED"').replace("String(taps)", '"RECOVERED"'));
  const hidden = await command(p.root, ["push", p.module, "--out", p.out, "--timeout", "10"]);
  const status = await readStatus(p.config.folder);
  expect(hidden.code, JSON.stringify({ hidden, refused, reconfirmed, status, logs: p.logs })).toBe(0);
  expect(reconfirmed?.state).toBe("running");
  expect(reconfirmed?.id).toBe(p.oldId);
  // Independent atomic records can share millisecond timestamp precision;
  // their distinct states and the serialized scan establish publication order.
  expect((reconfirmed?.at ?? "") >= (refused?.at ?? prior?.at ?? "")).toBe(true);
  expect(recoveryPreparations).toBeGreaterThan(0);
  expect(status?.state).toBe("running");
  expect(status?.id).not.toBe(p.oldId);
  p.events.slotAppeared(p.slot);
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain("RECOVERED"); });
}, 30_000);

it.each(["changed", "unchanged"] as const)("preserves a %s push refusal when automatic recovery finishes before the producer reads its answer", async kind => {
  const p = await installed(undefined, undefined, (deckModule, outDir) => packDeck({ deckModule, outDir, profileName: "Sentinel" }));
  const counter = join(p.root, "src/keys/counter.tsx");
  let attemptedId = p.oldId;
  const held = barrier();
  const releaseAttempt = barrier();
  const producerReading = barrier();
  const releaseProducer = barrier();
  const recovered = barrier();
  const gate = join(p.root, "release-before-request-read");
  cleanup.push(async () => { releaseAttempt.release(); releaseProducer.release(); await writeFile(gate, "release"); });
  if (kind === "changed") {
    await writeFile(counter, (await readFile(counter, "utf8")).replace("String(taps)", '"CANDIDATE"'));
    const candidateOut = join(p.root, "candidate");
    await packDeck({ deckModule: p.module, outDir: candidateOut, profileName: p.config.profileKey.name });
    const candidateId = await readCurrent(join(candidateOut, "live"));
    if (candidateId === undefined) throw new Error("Pack must select its build.");
    attemptedId = candidateId;
    await cp(join(candidateOut, "live", candidateId), join(p.config.folder, candidateId), { recursive: true });
    await holdWorker(join(p.config.folder, candidateId, "worker.js"), "mounted", gate);
    p.onLog(line => { if (line.includes("LIFECYCLE_HELD")) held.release(); });
  }
  // Only the public producer's asynchronous chain is paused. The real shell
  // may publish refusal and complete automatic recovery without any held I/O.
  const producer = new AsyncLocalStorage<boolean>();
  let requestPrepared = false;
  let attemptHeld = false;
  let recoveryPrepared = false;
  const refusals: { readonly id: string; readonly at: string }[] = [];
  fileGate.beforeWrite = async (path, data) => {
    if (String(path).startsWith(join(p.config.folder, "request.json."))) requestPrepared = true;
    if (!String(path).startsWith(join(p.config.folder, "status.json.")) || typeof data !== "string") return;
    const status = JSON.parse(data) as { id: string; state: string; at: string };
    if (status.state === "refused") refusals.push(status);
    if (status.id !== p.oldId || status.state !== "running") return;
    if (kind === "unchanged" && !attemptHeld) {
      attemptHeld = true;
      held.release();
      await releaseAttempt.ready;
    } else if (refusals.length > 0) recoveryPrepared = true;
  };
  fileGate.beforeRead = async path => {
    if (producer.getStore() === true && requestPrepared && (String(path) === join(p.config.folder, "status.json") || String(path) === join(p.config.folder, "response.json"))) {
      producerReading.release();
      await releaseProducer.ready;
    }
    // Recovery acknowledgement committed before the next scan's current read.
    if (producer.getStore() !== true && recoveryPrepared && String(path) === join(p.config.folder, "current")) recovered.release();
  };
  const pushed = producer.run(true, () => pushDeck({ deckModule: p.module, outDir: p.out, profileName: p.config.profileKey.name, timeoutMs: 10_000 }));
  await Promise.all([held.ready, producerReading.ready]);
  const request = await readJson<PushRequest>(join(p.config.folder, "request.json"));
  expect(request?.id).toBe(attemptedId);
  p.events.slotAppeared({ ...p.slot, slot: "invalid-key", coordinates: { row: 0, column: 1 }, pageIndex: undefined });
  p.events.slotDisappeared("invalid-key");
  releaseAttempt.release();
  await writeFile(gate, "release");
  await recovered.ready;
  const mounting = await readStatus(p.config.folder);
  expect(mounting?.id).toBe(p.oldId);
  expect(mounting?.state).toBe("running");
  expect(refusals).toHaveLength(1);
  expect(refusals[0]?.id).toBe(attemptedId);
  expect((mounting?.at ?? "") >= (refusals[0]?.at ?? "")).toBe(true);
  expect(await readCurrent(p.config.folder)).toBe(p.oldId);
  expect(p.images.some(output => svg(output.image).includes("CANDIDATE"))).toBe(false);
  if (kind === "changed") expect(p.logs.filter(line => line.includes("LIFECYCLE_HELD"))).toHaveLength(1);
  p.events.keyDown(p.slot.slot); p.events.keyUp(p.slot.slot);
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain(">2<"); });
  releaseProducer.release();
  const result = await pushed;
  expect(result.code, JSON.stringify({ result, mounting, refusals, logs: p.logs })).toBe(1);
  expect(result.message).toMatch(/page index.*reinstall/);
  expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toMatchObject({ id: attemptedId, requestId: request?.requestId, at: refusals[0]?.at, state: "refused" });
  expect(result.code === 1 ? result.installSteps : undefined).toMatch(/Preferences.*Plugins.*uninstall LiquiDeck.*install fresh/);
  expect(result.code === 1 ? result.installSteps : undefined).toContain(`open '${join(p.out, "com.liquideck.plugin.streamDeckPlugin")}'`);
  expect((await readFile(join(p.out, "com.liquideck.plugin.streamDeckPlugin"))).byteLength).toBeGreaterThan(0);
  expect(await readStatus(p.config.folder)).toEqual(mounting);
  // A new request for the same refused build has its own identity and may now
  // succeed. An earlier refusal must not poison it, including unchanged code.
  expect((await pushDeck({ deckModule: p.module, outDir: p.out, profileName: p.config.profileKey.name, timeoutMs: 10_000 })).code).toBe(0);
  const later = await readJson<PushRequest>(join(p.config.folder, "request.json"));
  expect(later?.id).toBe(request?.id);
  expect((later?.at ?? "") > (request?.at ?? "")).toBe(true);
  expect((await readStatus(p.config.folder))?.state).toBe("running");
}, 30_000);

it("mounts a changed selection without a request and publishes no push response", async () => {
  const p = await installed();
  const candidateId = await candidateBuild(p, "CANDIDATE");
  expect(await readJson<PushRequest>(join(p.config.folder, "request.json"))).toBeUndefined();
  await writeCurrent(p.config.folder, candidateId);
  await until(async () => { expect(await readStatus(p.config.folder)).toMatchObject({ id: candidateId, state: "running" }); });
  expect(await readCurrent(p.config.folder)).toBe(candidateId);
  expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toBeUndefined();
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain("CANDIDATE"); });
}, 30_000);

/** A directory at the response path makes every read and replacement of that record fail with real I/O errors. */
async function blockResponse(folder: string): Promise<() => Promise<void>> {
  await mkdir(join(folder, "response.json"));
  return () => rm(join(folder, "response.json"), { recursive: true, force: true });
}

it("keeps the active deck running when an unchanged push's response cannot be published after its running status", async () => {
  // The gate file exists, so a stop is never held; LIFECYCLE_HELD only reports that the worker was told to stop.
  const p = await installed(async (worker, root) => { await writeFile(join(root, "stop-gate"), "open"); await holdWorker(worker, "stopped", join(root, "stop-gate")); });
  const unblock = await blockResponse(p.config.folder);
  const faulted = await request(p.config.folder, p.oldId);
  await until(async () => {
    const status = await readStatus(p.config.folder);
    expect(status?.id).toBe(p.oldId);
    expect(status?.state).toBe("running");
    expect((status?.at ?? "") >= faulted.at).toBe(true);
  });
  // A later request is served by the same serialized scan queue, so its answer
  // proves the faulted activation, including any post-commit cleanup, finished.
  await unblock();
  const later = await request(p.config.folder, p.oldId);
  await until(async () => {
    expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toMatchObject({ id: p.oldId, requestId: later.requestId, state: "running" });
  });
  expect(p.logs.filter(line => line.includes("LIFECYCLE_HELD"))).toEqual([]);
  expect(p.logs.some(line => line.includes("response") && line.includes("EISDIR"))).toBe(true);
  const status = await readStatus(p.config.folder);
  expect(status?.id).toBe(p.oldId);
  expect(status?.state).toBe("running");
  expect(await readCurrent(p.config.folder)).toBe(p.oldId);
  // The original worker still owns its count: the second tap reads 2, not a fresh worker's 1.
  p.events.keyDown(p.slot.slot);
  p.events.keyUp(p.slot.slot);
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain(">2<"); });
}, 30_000);

it("retires only the real predecessor when a changed push's response cannot be published after commit, without rolling back", async () => {
  const p = await installed(async (worker, root) => { await writeFile(join(root, "stop-gate"), "open"); await holdWorker(worker, "stopped", join(root, "stop-gate")); });
  const counter = join(p.root, "src/keys/counter.tsx");
  await writeFile(counter, (await readFile(counter, "utf8")).replace("String(taps)", "`C${taps}`"));
  const candidateOut = join(p.root, "candidate");
  await packDeck({ deckModule: p.module, outDir: candidateOut, profileName: p.config.profileKey.name });
  const candidateId = await readCurrent(join(candidateOut, "live"));
  if (candidateId === undefined) throw new Error("Pack must select its build.");
  expect(candidateId).not.toBe(p.oldId);
  await cp(join(candidateOut, "live", candidateId), join(p.config.folder, candidateId), { recursive: true });
  const unblock = await blockResponse(p.config.folder);
  const faulted = await request(p.config.folder, candidateId, true);
  await writeCurrent(p.config.folder, candidateId);
  await until(async () => {
    const status = await readStatus(p.config.folder);
    expect(status?.id).toBe(candidateId);
    expect(status?.state).toBe("running");
    expect((status?.at ?? "") >= faulted.at).toBe(true);
  });
  await unblock();
  const later = await request(p.config.folder, candidateId);
  await until(async () => {
    expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toMatchObject({ id: candidateId, requestId: later.requestId, state: "running" });
  });
  // The predecessor, and only it, was stopped; the committed candidate was neither rolled back nor replaced.
  expect(p.logs.filter(line => line.includes("LIFECYCLE_HELD"))).toHaveLength(1);
  expect(p.logs.some(line => line.includes("response") && line.includes("EISDIR"))).toBe(true);
  expect(await readCurrent(p.config.folder)).toBe(candidateId);
  expect((await readStatus(p.config.folder))?.id).toBe(candidateId);
  expect(svg(p.images.at(-1)?.image)).toContain("C0");
  p.events.keyDown(p.slot.slot);
  p.events.keyUp(p.slot.slot);
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain("C1"); });
}, 30_000);

it("restores profile recovery after a refused push whose response cannot be published", async () => {
  const p = await installed();
  const counter = join(p.root, "src/keys/counter.tsx");
  await writeFile(counter, (await readFile(counter, "utf8")).replace("String(taps)", '"CANDIDATE"'));
  const candidateOut = join(p.root, "candidate");
  await packDeck({ deckModule: p.module, outDir: candidateOut, profileName: p.config.profileKey.name });
  const candidateId = await readCurrent(join(candidateOut, "live"));
  if (candidateId === undefined) throw new Error("Pack must select its build.");
  await cp(join(candidateOut, "live", candidateId), join(p.config.folder, candidateId), { recursive: true });
  const gate = join(p.root, "release-mounted");
  cleanup.push(() => writeFile(gate, "release"));
  await holdWorker(join(p.config.folder, candidateId, "worker.js"), "mounted", gate);
  const held = barrier();
  p.onLog(line => { if (line.includes("LIFECYCLE_HELD")) held.release(); });
  const refusals: { readonly id: string; readonly at: string }[] = [];
  fileGate.beforeWrite = (path, data) => {
    if (String(path).startsWith(join(p.config.folder, "status.json.")) && typeof data === "string") {
      const status = JSON.parse(data) as { id: string; state: string; at: string };
      if (status.state === "refused") refusals.push(status);
    }
    return Promise.resolve();
  };
  const unblock = await blockResponse(p.config.folder);
  cleanup.push(unblock);
  await request(p.config.folder, candidateId, true);
  await writeCurrent(p.config.folder, candidateId);
  await held.ready;
  // A transient incompatible appearance during preparation refuses the
  // candidate and revokes profile confirmation for the restored deck.
  p.events.slotAppeared({ ...p.slot, slot: "invalid-key", coordinates: { row: 0, column: 1 }, pageIndex: undefined });
  p.events.slotDisappeared("invalid-key");
  await writeFile(gate, "release");
  // The restored deck's cache is compatible again, so it must earn a fresh
  // running acknowledgement even though the refusal's response failed.
  await until(async () => {
    const status = await readStatus(p.config.folder);
    expect(refusals.map(refusal => refusal.id)).toContain(candidateId);
    expect(status?.id).toBe(p.oldId);
    expect(status?.state).toBe("running");
    expect((status?.at ?? "") >= (refusals.find(refusal => refusal.id === candidateId)?.at ?? "~")).toBe(true);
  });
  expect(p.logs.some(line => line.includes("response") && line.includes("EISDIR"))).toBe(true);
  expect(await readCurrent(p.config.folder)).toBe(p.oldId);
  expect(p.images.some(output => svg(output.image).includes("CANDIDATE"))).toBe(false);
  p.events.keyDown(p.slot.slot);
  p.events.keyUp(p.slot.slot);
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain(">2<"); });
}, 30_000);

it("keeps a crashed deck down across slot changes until the next push", async () => {
  const p = await installed(crashableWorker);
  const started = (): number => p.logs.filter(line => line.includes("WORKER_STARTED")).length;
  expect(started()).toBe(1);
  await writeFile(join(p.root, "crash-trigger"), "crash");
  await until(async () => {
    const status = await readStatus(p.config.folder);
    expect(status).toMatchObject({ id: p.oldId, state: "refused" });
    expect(status?.reason).toContain("SENTINEL_CRASH");
  });
  await writeFile(join(p.root, "crash-trigger"), "calm");
  // A page flip: the installed slot disappears and the same layout reappears.
  p.events.slotDisappeared(p.slot.slot);
  p.events.slotAppeared(p.slot);
  // A request for an absent build is refused by the same serialized scan
  // queue, so its refusal proves every scan woken by the flip has finished.
  const absent = "f".repeat(64);
  await request(p.config.folder, absent);
  await until(async () => { expect(await readStatus(p.config.folder)).toMatchObject({ id: absent, state: "refused" }); });
  expect(started()).toBe(1);
  expect(await readCurrent(p.config.folder)).toBe(p.oldId);
  // The next push of the selected build is what mounts a fresh worker.
  const next = await request(p.config.folder, p.oldId);
  await until(async () => {
    expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toMatchObject({ id: p.oldId, requestId: next.requestId, state: "running" });
  });
  expect(started()).toBe(2);
}, 30_000);

it("does not acknowledge in-place profile recovery when the SDK rejects its replayed picture", async () => {
  const p = await installed();
  p.events.slotAppeared({ ...p.slot, slot: "invalid-key", coordinates: { row: 0, column: 1 }, pageIndex: undefined });
  await until(async () => { expect(await readStatus(p.config.folder)).toMatchObject({ id: p.oldId, state: "refused" }); });
  const written: string[] = [];
  const rejected = barrier();
  const settledScan = barrier();
  const absent = "f".repeat(64);
  fileGate.beforeWrite = (path, data) => {
    if (String(path).startsWith(join(p.config.folder, "status.json.")) && typeof data === "string") {
      const status = JSON.parse(data) as { id: string; state: string; reason?: string };
      written.push(status.state);
      if (status.state === "refused" && status.reason?.includes("SENTINEL_SDK_REFUSED") === true) rejected.release();
      if (status.state === "refused" && status.id === absent) settledScan.release();
    }
    return Promise.resolve();
  };
  const attempted = barrier();
  let attempts = 0;
  p.onImage(() => { attempts += 1; attempted.release(); return Promise.reject(new Error("SENTINEL_SDK_REFUSED")); });
  // The compatible cache returns, so the accepted worker replays in place.
  p.events.slotDisappeared("invalid-key");
  await attempted.ready;
  // Wait for the replay's own refusal before asking the scan queue to settle.
  // Otherwise that refusal can overwrite the later request's status.
  await rejected.ready;
  await request(p.config.folder, absent);
  await settledScan.ready;
  // Every scan queued by that refusal finishes before an absent build's
  // refusal. Without a fresh slot event or push, nothing replays again. The
  // rejected picture fails the accepted worker, so a retry would have to draw
  // again, in place or through a new worker, and reach the SDK a second time.
  expect(attempts).toBe(1);
  // Running is never published for a replay whose picture the SDK did not accept.
  expect(written).not.toContain("running");
}, 30_000);

it("keeps a deck that crashed after its slots disappeared down when installed slots return", async () => {
  const p = await installed(crashableWorker);
  const mark = p.logs.length;
  const started = (): number => p.logs.filter(line => line.includes("WORKER_STARTED")).length;
  // An incompatible appearance revokes profile confirmation and is refused.
  p.events.slotAppeared({ ...p.slot, slot: "invalid-key", coordinates: { row: 0, column: 1 }, pageIndex: undefined });
  await until(async () => { expect(await readStatus(p.config.folder)).toMatchObject({ id: p.oldId, state: "refused" }); });
  // Every slot disappears, then the accepted deck crashes.
  p.events.slotDisappeared("invalid-key");
  p.events.slotDisappeared(p.slot.slot);
  await writeFile(join(p.root, "crash-trigger"), "crash");
  await until(async () => { expect((await readStatus(p.config.folder))?.reason).toContain("SENTINEL_CRASH"); });
  await writeFile(join(p.root, "crash-trigger"), "calm");
  // Requests for absent builds are refused by the serialized scan queue, so
  // each refusal proves every scan queued before it has finished.
  const first = "e".repeat(64);
  await request(p.config.folder, first);
  await until(async () => { expect(await readStatus(p.config.folder)).toMatchObject({ id: first, state: "refused" }); });
  p.events.slotAppeared(p.slot);
  const second = "f".repeat(64);
  await request(p.config.folder, second);
  await until(async () => { expect(await readStatus(p.config.folder)).toMatchObject({ id: second, state: "refused" }); });
  expect(started()).toBe(1);
  // The unchanged selection was already refused; no scan republished it as missing slots.
  expect(p.logs.slice(mark).filter(line => line.includes("No installed slots"))).toEqual([]);
  expect(await readCurrent(p.config.folder)).toBe(p.oldId);
  // The next push of the selected build is what mounts a fresh worker.
  const next = await request(p.config.folder, p.oldId);
  await until(async () => {
    expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toMatchObject({ id: p.oldId, requestId: next.requestId, state: "running" });
  });
  expect(started()).toBe(2);
}, 30_000);

it("waits for the next push after an in-place profile reacknowledgement times out, without retrying on slot changes", async () => {
  const p = await installed(replayDroppingWorker);
  const timeouts = (): number => p.logs.filter(line => line.includes("did not answer replayed")).length;
  const waits = ownDeadlines(10_000, cleanup);
  await writeFile(join(p.root, "replay-trigger"), "drop");
  // A transient incompatible appearance is refused; its disappearance asks
  // the accepted worker to replay in place, and that replay never answers.
  p.events.slotAppeared({ ...p.slot, slot: "invalid-key", coordinates: { row: 0, column: 1 }, pageIndex: undefined });
  await until(async () => { expect(await readStatus(p.config.folder)).toMatchObject({ id: p.oldId, state: "refused" }); });
  p.events.slotDisappeared("invalid-key");
  await until(() => { expect(waits.pending()).toBe(1); });
  waits.expire();
  await until(() => { expect(timeouts()).toBe(1); });
  // A page flip is not a push.
  p.events.slotDisappeared(p.slot.slot);
  p.events.slotAppeared(p.slot);
  // A request for an absent build is refused by the serialized scan queue,
  // after every scan queued by the timeout's rollback and by the page flip.
  const absent = "f".repeat(64);
  await request(p.config.folder, absent);
  await expect.poll(async () => (await readStatus(p.config.folder))?.id, { timeout: 15_000 }).toBe(absent);
  expect(timeouts()).toBe(1);
  // The next push reacknowledges the same worker once its replay answers.
  await writeFile(join(p.root, "replay-trigger"), "pass");
  const next = await request(p.config.folder, p.oldId);
  await until(async () => {
    expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toMatchObject({ id: p.oldId, requestId: next.requestId, state: "running" });
  });
  p.events.keyDown(p.slot.slot);
  p.events.keyUp(p.slot.slot);
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain(">2<"); });
}, 90_000);


it("refuses an unchanged push when its worker file disappears during acknowledgement", async () => {
  const p = await installed();
  const directory = join(p.config.folder, p.oldId);
  const worker = join(directory, "worker.js");
  let removed = false;
  fileGate.beforeWrite = async (path, data) => {
    if (removed || !String(path).startsWith(join(p.config.folder, "status.json.")) || typeof data !== "string") return;
    const status = JSON.parse(data) as { state: string; id: string };
    if (status.state !== "running" || status.id !== p.oldId) return;
    removed = true;
    await rm(worker);
  };
  const push = () => command(p.root, ["push", p.module, "--out", p.out, "--timeout", "4"]);
  const result = await push();
  expect(removed).toBe(true);
  expect(result).toMatchObject({ code: 1, stdout: "" });
  expect(result.stderr).toContain('Delete "' + directory + '" and push again.');
  const attempt = await readJson<PushRequest>(join(p.config.folder, "request.json"));
  expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toMatchObject({
    id: p.oldId, requestId: attempt?.requestId, state: "refused",
  });
  await expect(readFile(worker)).rejects.toMatchObject({ code: "ENOENT" });
  await rm(directory, { recursive: true });
  expect((await push()).code).toBe(0);
  expect(await readCurrent(p.config.folder)).toBe(p.oldId);
}, 30_000);

it.each(["obstructed", "pending"] as const)("publishes an exact refusal independently of %s mount status", async obstruction => {
  const p = await installed();
  const statusPath = join(p.config.folder, "status.json");
  const statusStarted = barrier();
  const release = barrier();
  cleanup.push(() => { release.release(); return Promise.resolve(); });
  fileGate.beforeWrite = async (path, data) => {
    if (!String(path).startsWith(statusPath + ".") || typeof data !== "string") return;
    if ((JSON.parse(data) as { state: string }).state !== "refused") return;
    statusStarted.release();
    if (obstruction === "pending") {
      await release.ready;
    } else {
      await rename(statusPath, statusPath + ".prior");
      await mkdir(statusPath);
    }
  };
  const deck = await readFile(p.module, "utf8");
  await writeFile(p.module, deck.replace('pages: [page("Home", [at(0, 0, counter())])]', 'pages: [page("Home", [at(0, 0, counter())]), page("Work", [])]'));
  const pushed = command(p.root, ["push", p.module, "--out", p.out, "--timeout", "2"]);
  await statusStarted.ready;
  try {
    const result = await pushed;
    expect(result).toMatchObject({ code: 1, stdout: "" });
    expect(result.stderr).toContain("this change adds profile pages.");
    expect(result.stderr).toContain("Install recovery");
    const attempt = await readJson<PushRequest>(join(p.config.folder, "request.json"));
    expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toMatchObject({
      id: attempt?.id, requestId: attempt?.requestId, state: "refused", reason: "this change adds profile pages.",
    });
    expect(await readCurrent(p.config.folder)).toBe(p.oldId);
  } finally { release.release(); }
  if (obstruction === "obstructed") {
    await until(() => { expect(p.logs.some(line => /status.json.*EISDIR|EISDIR.*status.json/i.test(line))).toBe(true); });
  }
}, 30_000);
