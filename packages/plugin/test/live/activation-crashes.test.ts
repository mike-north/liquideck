/** Activation preserves request identity and recovery authority across worker crashes. */
import { barrier, candidateBuild, cleanup, crash, crashWhileBusy, crashableWorker, fileGate, holdWorker, installed, request, revokeAndHide, settled, statusOf, svg, until, workerFixture } from "./activation-fixture.js";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { expect, it, vi } from "vitest";
import { readCurrent, readJson, writeCurrent, writeJson, type PushRequest, type PushResponse } from "../../src/live/live-folder.js";

it("answers an unchanged re-push with its own reacknowledgement when a profile fault is reported before that push is read", async () => {
  const p = await installed();
  // Pause the underlying status publication while the exact request arrives.
  let armed = true;
  const alerting = barrier();
  const release = barrier();
  cleanup.push(() => { release.release(); return Promise.resolve(); });
  fileGate.beforeWrite = async (path, data) => {
    if (!armed || !String(path).includes("status.json.") || typeof data !== "string") return;
    if ((JSON.parse(data) as { state?: string }).state !== "refused") return;
    armed = false;
    alerting.release();
    await release.ready;
  };
  p.events.slotAppeared({ ...p.slot, slot: "invalid-key", coordinates: { row: 0, column: 1 }, pageIndex: undefined });
  await alerting.ready;
  // The agent re-pushes the unchanged deck, and the incompatible slot leaves
  // before the fault's refusal is published.
  const repush = await request(p.config.folder, p.oldId);
  p.events.slotDisappeared("invalid-key");
  release.release();
  // The fault is the accepted generation's outcome, not the push's. The push
  // is answered by its own handling, which reacknowledges the deck.
  await until(async () => {
    expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toMatchObject({ id: p.oldId, requestId: repush.requestId, state: "running" });
  });
  await until(async () => { expect(await statusOf(p.config.folder)).toMatchObject({ id: p.oldId, state: "running" }); });
  expect(p.logs.some(line => line.includes("no valid physical page index or matching profile layout"))).toBe(true);
}, 30_000);

it("answers an unchanged re-push with its own mount when the deck fails during a profile fault's recovery before that push is read", async () => {
  const p = await installed(crashableWorker);
  const started = (): number => p.logs.filter(line => line.includes("WORKER_STARTED")).length;
  p.events.slotAppeared({ ...p.slot, slot: "invalid-key", coordinates: { row: 0, column: 1 }, pageIndex: undefined });
  await until(async () => { expect(await statusOf(p.config.folder)).toMatchObject({ id: p.oldId, state: "refused" }); });
  // The compatible cache returns, so the accepted deck replays in place to
  // recover. Hold that replay's picture.
  let armed = true;
  const replaying = barrier();
  const release = barrier();
  cleanup.push(() => { release.release(); return Promise.resolve(); });
  p.onImage(async () => {
    if (!armed) return;
    armed = false;
    replaying.release();
    await release.ready;
  });
  p.events.slotDisappeared("invalid-key");
  await replaying.ready;
  // The agent re-pushes the unchanged deck, which then fails during the
  // recovery's replay.
  const repush = await request(p.config.folder, p.oldId);
  await crashWhileBusy(p);
  release.release();
  // That failure belongs to the recovery, not the push. The push is answered
  // by its own handling, which mounts a fresh worker.
  await until(async () => {
    expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toMatchObject({ id: p.oldId, requestId: repush.requestId, state: "running" });
  });
  expect(started()).toBe(2);
  expect(p.logs).toContain("SENTINEL_CRASH");
}, 30_000);

it("answers an unchanged re-push with its own refusal when a profile fault's recovery acknowledged the deck before that push is read", async () => {
  const p = await installed();
  p.events.slotAppeared({ ...p.slot, slot: "invalid-key", coordinates: { row: 0, column: 1 }, pageIndex: undefined });
  await until(async () => { expect(await statusOf(p.config.folder)).toMatchObject({ id: p.oldId, state: "refused" }); });
  // The compatible cache returns, so the accepted deck replays in place to
  // recover. Hold that replay's picture.
  let armed = true;
  const replaying = barrier();
  const release = barrier();
  cleanup.push(() => { release.release(); return Promise.resolve(); });
  p.onImage(async () => {
    if (!armed) return;
    armed = false;
    replaying.release();
    await release.ready;
  });
  p.events.slotDisappeared("invalid-key");
  await replaying.ready;
  // The agent re-pushes the unchanged deck while the recovery replays.
  const repush = await request(p.config.folder, p.oldId);
  // Once the recovery has acknowledged the deck, an incompatible slot
  // arrives before the push's own handling examines the cache.
  let injected = false;
  fileGate.beforeRead = path => {
    if (injected || String(path) !== join(p.config.folder, "request.json")) return Promise.resolve();
    injected = true;
    p.events.slotAppeared({ ...p.slot, slot: "invalid-key", coordinates: { row: 0, column: 1 }, pageIndex: undefined });
    return Promise.resolve();
  };
  release.release();
  // The recovery's acknowledgement is the accepted generation's outcome. The
  // push is answered by its own handling, which the new slot refuses.
  await until(async () => {
    const response = await readJson<PushResponse>(join(p.config.folder, "response.json"));
    expect(response).toMatchObject({ id: p.oldId, requestId: repush.requestId, state: "refused" });
    expect(response?.reason).toMatch(/matching profile layout/);
  });
  expect(injected).toBe(true);
}, 30_000);

/** Make a worker log its thread id under a label, so a test can tell which deck a termination ended. */
async function identified(entry: string, label: string): Promise<void> {
  const worker = await workerFixture(entry);
  const code = await readFile(worker, "utf8");
  await writeFile(worker, `
    import { parentPort as idPort, threadId as idThread } from 'node:worker_threads';
    idPort.postMessage({ type: 'log', level: 'info', line: ${JSON.stringify(`${label}:`)} + String(idThread) });
    ${code}`);
}

/** The thread id a labelled worker logged when it started. */
function threadOf(p: Awaited<ReturnType<typeof installed>>, label: string): number {
  const line = p.logs.find(entry => entry.startsWith(`[info] ${label}:`));
  if (line === undefined) throw new Error(`The ${label} worker must have started.`);
  return Number(line.slice(`[info] ${label}:`.length));
}

/**
 * Record the thread id of every worker whose termination has completed. A
 * termination resolves only once its thread has exited, which a stalled but
 * live worker cannot fake.
 */
function terminations(): number[] {
  const ended: number[] = [];
  // eslint-disable-next-line @typescript-eslint/unbound-method -- Observe real disposal while preserving the native method's worker receiver.
  const terminate = Worker.prototype.terminate;
  const spy = vi.spyOn(Worker.prototype, "terminate").mockImplementation(function(this: Worker) {
    const id = this.threadId;
    return terminate.call(this).then(code => { ended.push(id); return code; });
  });
  cleanup.push(() => { spy.mockRestore(); return Promise.resolve(); });
  return ended;
}

/** Every status record the shell writes, in order, including ones a later write replaces. */
function statusWrites(folder: string): { readonly id: string; readonly state: string }[] {
  const written: { readonly id: string; readonly state: string }[] = [];
  fileGate.beforeWrite = (path, data) => {
    if (String(path).startsWith(join(folder, "status.json.")) && typeof data === "string") written.push(JSON.parse(data) as { id: string; state: string });
    return Promise.resolve();
  };
  return written;
}

it("records, logs, reports and retires a deck that crashed during a hand-over whose candidate is then refused (predecessor crash lost on refused hand-over)", async () => {
  const ended = terminations();
  const p = await installed(async (worker, root) => { await crashableWorker(worker, root); await identified(worker, "PREDECESSOR"); });
  const predecessor = threadOf(p, "PREDECESSOR");
  const candidateId = await candidateBuild(p, "CANDIDATE");
  const gate = join(p.root, "release-replayed");
  cleanup.push(() => writeFile(gate, "release"));
  await holdWorker(join(p.config.folder, candidateId, "worker.js"), "replayed", gate);
  const held = barrier();
  p.onLog(line => { if (line.includes("LIFECYCLE_HELD")) held.release(); });
  const pushed = await request(p.config.folder, candidateId, true);
  await writeCurrent(p.config.folder, candidateId);
  // The candidate has mounted, so the accepted deck is retired and awaits
  // restoration; it crashes only now, while it is no longer the active deck.
  await held.ready;
  await crashWhileBusy(p);
  // An incompatible slot then refuses the candidate.
  p.events.slotAppeared({ ...p.slot, slot: "invalid-key", coordinates: { row: 0, column: 1 }, pageIndex: undefined });
  await writeFile(gate, "release");
  await until(async () => {
    expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toMatchObject({ id: candidateId, requestId: pushed.requestId, state: "refused" });
  });
  // The crash is reported as the status of the deck that crashed, and the
  // crashed worker's thread is ended.
  await until(async () => { expect(await statusOf(p.config.folder)).toMatchObject({ id: p.oldId, state: "refused", reason: "SENTINEL_CRASH" }); });
  await until(() => { expect(ended).toContain(predecessor); });
  expect(await readCurrent(p.config.folder)).toBe(p.oldId);
  // Every scan queued so far has finished, and the crash was logged once.
  p.events.slotDisappeared("invalid-key");
  await settled(p.config.folder, "f".repeat(64));
  expect(p.logs.filter(line => line === "SENTINEL_CRASH")).toHaveLength(1);
}, 60_000);

it("only logs a deck that crashed during a hand-over whose candidate is then accepted (predecessor crash on accepted hand-over)", async () => {
  const ended = terminations();
  const p = await installed(async (worker, root) => { await crashableWorker(worker, root); await identified(worker, "PREDECESSOR"); });
  const predecessor = threadOf(p, "PREDECESSOR");
  const candidateId = await candidateBuild(p, "CANDIDATE");
  const candidateWorker = join(p.config.folder, candidateId, "worker.js");
  const gate = join(p.root, "release-replayed");
  cleanup.push(() => writeFile(gate, "release"));
  await holdWorker(candidateWorker, "replayed", gate);
  await identified(candidateWorker, "CANDIDATE");
  const held = barrier();
  p.onLog(line => { if (line.includes("LIFECYCLE_HELD")) held.release(); });
  const written = statusWrites(p.config.folder);
  await writeCurrent(p.config.folder, candidateId);
  const pushed = await request(p.config.folder, candidateId);
  // The accepted deck crashes while retired, and the candidate then mounts.
  await held.ready;
  await crashWhileBusy(p);
  await writeFile(gate, "release");
  await until(async () => {
    expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toMatchObject({ id: candidateId, requestId: pushed.requestId, state: "running" });
  });
  // The crashed predecessor is superseded: its crash is only logged, and its
  // thread is ended.
  await until(() => { expect(p.logs).toContain("A replaced deck failed: SENTINEL_CRASH"); });
  await until(() => { expect(ended).toContain(predecessor); });
  expect(await statusOf(p.config.folder)).toMatchObject({ id: candidateId, state: "running" });
  expect(await readCurrent(p.config.folder)).toBe(candidateId);
  // The candidate is still the running deck: a repeated push is answered by it
  // without starting another worker.
  const repeated = await request(p.config.folder, candidateId);
  await until(async () => {
    expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toMatchObject({ id: candidateId, requestId: repeated.requestId, state: "running" });
  });
  const candidate = threadOf(p, "CANDIDATE");
  expect(p.logs.filter(line => line.startsWith("[info] CANDIDATE:"))).toHaveLength(1);
  expect(ended).not.toContain(candidate);
  expect(p.logs.filter(line => line.includes("A replaced deck failed"))).toHaveLength(1);
  expect(p.logs).not.toContain("SENTINEL_CRASH");
  expect(written.filter(status => status.id === p.oldId && status.state === "refused")).toEqual([]);
}, 60_000);

it("reports a candidate that crashes while its acceptance is still being answered, even if the deck it replaced crashes too (accepted deck's crash overwritten by its predecessor's)", async () => {
  const ended = terminations();
  const p = await installed(async (worker, root) => { await crashableWorker(worker, root); await identified(worker, "PREDECESSOR"); await holdWorker(worker, "released", join(root, "release-predecessor")); });
  const predecessor = threadOf(p, "PREDECESSOR");
  const candidateId = await candidateBuild(p, "CANDIDATE");
  const candidateWorker = join(p.config.folder, candidateId, "worker.js");
  // The candidate crashes on its own trigger, independently of its predecessor.
  const candidateRoot = join(p.root, "candidate-trigger");
  await mkdir(candidateRoot);
  await crashableWorker(candidateWorker, candidateRoot);
  await identified(candidateWorker, "CANDIDATE");
  // Hold the running response after acceptance. Retirement begins at
  // commitment, so keep the predecessor's release answer pending as well;
  // both workers must still exist when their independent crash triggers fire.
  let armed = true;
  const answering = barrier();
  const release = barrier();
  cleanup.push(() => { release.release(); return Promise.resolve(); });
  fileGate.beforeWrite = async (path, data) => {
    if (!armed || !String(path).startsWith(join(p.config.folder, "response.json.")) || typeof data !== "string") return;
    const response = JSON.parse(data) as { id: string; state: string };
    if (response.id !== candidateId || response.state !== "running") return;
    armed = false;
    answering.release();
    await release.ready;
  };
  const failures = (): number => p.logs.filter(line => line === "[info] WORKER_FAILED").length;
  await request(p.config.folder, candidateId);
  await answering.ready;
  // The accepted candidate crashes first, then the deck it replaced.
  await writeFile(join(candidateRoot, "crash-trigger"), "report-failure");
  await until(() => { expect(failures()).toBe(1); });
  await writeFile(join(p.root, "crash-trigger"), "report-failure");
  await until(() => { expect(failures()).toBe(2); });
  release.release();
  // The selected deck is the candidate, so its crash is the reported status.
  await until(async () => { expect(await statusOf(p.config.folder)).toMatchObject({ state: "refused" }); });
  expect(await readCurrent(p.config.folder)).toBe(candidateId);
  expect(await statusOf(p.config.folder)).toMatchObject({ id: candidateId, state: "refused", reason: "SENTINEL_CRASH" });
  // Both crashed workers' threads are ended.
  const candidate = threadOf(p, "CANDIDATE");
  await until(() => { expect(ended).toEqual(expect.arrayContaining([predecessor, candidate])); });
}, 60_000);

it("reports a restored deck's later crash and keeps it down until a push, after its replacement was refused (restored deck still treated as retired)", async () => {
  const p = await installed(crashableWorker);
  const started = (): number => p.logs.filter(line => line.includes("WORKER_STARTED")).length;
  const candidateId = await candidateBuild(p, "CANDIDATE");
  const gate = join(p.root, "release-replayed");
  cleanup.push(() => writeFile(gate, "release"));
  await holdWorker(join(p.config.folder, candidateId, "worker.js"), "replayed", gate);
  const held = barrier();
  p.onLog(line => { if (line.includes("LIFECYCLE_HELD")) held.release(); });
  await writeCurrent(p.config.folder, candidateId);
  const pushed = await request(p.config.folder, candidateId);
  await held.ready;
  // An incompatible slot refuses the candidate, so the accepted deck is restored.
  p.events.slotAppeared({ ...p.slot, slot: "invalid-key", coordinates: { row: 0, column: 1 }, pageIndex: undefined });
  await writeFile(gate, "release");
  await until(async () => {
    expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toMatchObject({ id: candidateId, requestId: pushed.requestId, state: "refused" });
  });
  p.events.slotDisappeared("invalid-key");
  await settled(p.config.folder, "e".repeat(64));
  expect(await readCurrent(p.config.folder)).toBe(p.oldId);
  // The restored deck is the active deck again, so its crash is reported.
  await crash(p);
  expect(await statusOf(p.config.folder)).toMatchObject({ id: p.oldId, state: "refused", reason: "SENTINEL_CRASH" });
  // It stays down across slot changes until the next push.
  p.events.slotDisappeared(p.slot.slot);
  p.events.slotAppeared(p.slot);
  await settled(p.config.folder, "f".repeat(64));
  expect(started()).toBe(1);
  const next = await request(p.config.folder, p.oldId);
  await until(async () => {
    expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toMatchObject({ id: p.oldId, requestId: next.requestId, state: "running" });
  });
  expect(started()).toBe(2);
}, 60_000);

it("does not load a first deck that failed to load again on a slot change, but loads it on the next push (failed first deck loaded again)", async () => {
  // The first load waits until the gate is written, then fails if it says so.
  const gate = join(tmpdir(), `liquideck-first-load-${randomUUID()}`);
  cleanup.push(() => rm(gate, { force: true }));
  const p = await installed(async worker => {
    const code = await readFile(worker, "utf8");
    await writeFile(worker, `
      import { parentPort as loadPort } from 'node:worker_threads';
      import { readFile as loadRead } from 'node:fs/promises';
      import { setTimeout as loadWait } from 'node:timers/promises';
      loadPort.postMessage({ type: 'log', level: 'info', line: 'FIRST_LOADING' });
      let loadMode;
      while ((loadMode = await loadRead(${JSON.stringify(gate)}, 'utf8').catch(() => undefined)) === undefined) await loadWait(1);
      if (loadMode === 'fail') throw new Error('SENTINEL_FIRST_LOAD_FAILURE');
      ${code}`);
  }, undefined, undefined, false);
  const loads = (): number => p.logs.filter(line => line.includes("FIRST_LOADING")).length;
  const loading = barrier();
  p.onLog(line => { if (line.includes("FIRST_LOADING")) loading.release(); });
  // The first slot starts the first deck's mount, which waits at the gate.
  p.events.slotAppeared(p.slot);
  await loading.ready;
  // Slot changes while it mounts clear the shell's note of the selection.
  p.events.slotDisappeared("never-appeared");
  await writeFile(gate, "fail");
  await until(async () => {
    const status = await statusOf(p.config.folder);
    expect(status).toMatchObject({ id: p.oldId, state: "refused" });
    expect(status?.reason).toContain("SENTINEL_FIRST_LOAD_FAILURE");
  });
  // The deck now waits for a push: later slot changes never load it again.
  p.events.slotDisappeared(p.slot.slot);
  p.events.slotAppeared(p.slot);
  await settled(p.config.folder, "f".repeat(64));
  expect(loads()).toBe(1);
  // The next push of the selected build loads it.
  await writeFile(gate, "load");
  const next = await request(p.config.folder, p.oldId);
  await until(async () => {
    expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toMatchObject({ id: p.oldId, requestId: next.requestId, state: "running" });
  });
  expect(loads()).toBe(2);
  p.events.keyDown(p.slot.slot);
  p.events.keyUp(p.slot.slot);
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain(">1<"); });
}, 30_000);

it("gives a request published after the selection's acknowledgement was stamped its own fresh response (guard: answer predates request)", async () => {
  const p = await installed();
  const candidateId = await candidateBuild(p, "CANDIDATE");
  // Hold the candidate's running record after its timestamp is taken, so a
  // request can be created later than the acknowledgement it overlaps.
  let armed = true;
  let stamped = "";
  const held = barrier();
  const release = barrier();
  cleanup.push(() => { release.release(); return Promise.resolve(); });
  fileGate.beforeWrite = async (path, data) => {
    if (!armed || !String(path).startsWith(join(p.config.folder, "status.json.")) || typeof data !== "string") return;
    const status = JSON.parse(data) as { id: string; at: string };
    if (status.id !== candidateId) return;
    armed = false;
    stamped = status.at;
    held.release();
    await release.ready;
  };
  await writeCurrent(p.config.folder, candidateId);
  await held.ready;
  await until(() => { expect(new Date().toISOString() > stamped).toBe(true); });
  const pushed = await request(p.config.folder, candidateId);
  release.release();
  // The acknowledgement predates this request, so it cannot answer it: the
  // push must be given a fresh acknowledgement instead of waiting forever.
  await until(async () => {
    const response = await readJson<PushResponse>(join(p.config.folder, "response.json"));
    expect(response).toMatchObject({ id: candidateId, requestId: pushed.requestId, state: "running" });
    expect(response !== undefined && response.at >= pushed.at).toBe(true);
  });
}, 30_000);

it("answers a push whose request is first seen after its selected deck crashed with a fresh outcome, not the running answer from before the crash (guard: selection scan only)", async () => {
  const p = await installed();
  const candidateId = await candidateBuild(p, "CANDIDATE");
  await crashableWorker(join(p.config.folder, candidateId, "worker.js"), p.root);
  // The push stamps its request before selecting the candidate, but the
  // request becomes visible only after the selected deck has crashed.
  const record: PushRequest = { id: candidateId, requestId: randomUUID(), select: false, at: new Date().toISOString() };
  // After the selection's running record is written, the selection's scan
  // reads the request twice: once to answer it, and once, last, to handle it.
  // Neither read finds it, so the selection's answer is not bound to it.
  let acknowledged = false;
  let reads = 0;
  const selectionDone = barrier();
  fileGate.beforeWrite = (path, data) => {
    if (String(path).startsWith(join(p.config.folder, "status.json.")) && typeof data === "string" && (JSON.parse(data) as { id: string; state: string }).id === candidateId) acknowledged = true;
    return Promise.resolve();
  };
  fileGate.beforeRead = path => {
    if (acknowledged && String(path) === join(p.config.folder, "request.json") && ++reads === 2) selectionDone.release();
    return Promise.resolve();
  };
  await writeCurrent(p.config.folder, candidateId);
  await selectionDone.ready;
  const earlier = await statusOf(p.config.folder);
  expect(earlier).toMatchObject({ id: candidateId, state: "running" });
  // The selected deck crashes; that failure never becomes a push's answer.
  await crash(p);
  const crashed = await statusOf(p.config.folder);
  if (crashed === undefined) throw new Error("The crash must have been reported.");
  await writeJson(join(p.config.folder, "request.json"), record);
  // The running answer from before the crash describes a deck that is gone.
  // The push is handled afresh and loads the selected build again.
  await until(async () => {
    const response = await readJson<PushResponse>(join(p.config.folder, "response.json"));
    expect(response).toMatchObject({ id: candidateId, requestId: record.requestId, state: "running" });
    expect(response !== undefined && response.at > crashed.at).toBe(true);
  });
  expect(await statusOf(p.config.folder)).toMatchObject({ id: candidateId, state: "running" });
}, 30_000);

it("mounts the selected build that waits for slot evidence when a request for another build is refused after compatible slots arrive", async () => {
  // Regression: the refusal of a request for a build that is not the selection
  // was applied to the selection, which then waited for a push instead of the
  // slot evidence that had arrived while the request was being read.
  const p = await installed(undefined, undefined, undefined, false);
  const other = "b".repeat(64);
  // The selection is refused for slot evidence: an incompatible slot is present.
  p.events.slotAppeared({ ...p.slot, slot: "invalid-key", coordinates: { row: 0, column: 1 }, pageIndex: undefined });
  await until(async () => { expect(await statusOf(p.config.folder)).toMatchObject({ id: p.oldId, state: "refused" }); });
  const held = barrier();
  const release = barrier();
  cleanup.push(() => { release.release(); return Promise.resolve(); });
  fileGate.beforeRead = async path => {
    if (String(path) !== join(p.config.folder, other, "build.json")) return;
    held.release();
    await release.ready;
  };
  const pushed = await request(p.config.folder, other);
  await held.ready;
  // Compatible evidence arrives while the other build's metadata is read.
  p.events.slotDisappeared("invalid-key");
  p.events.slotAppeared(p.slot);
  release.release();
  await until(async () => {
    expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toMatchObject({ id: other, requestId: pushed.requestId, state: "refused" });
  });
  // No push for the selection: the slot evidence alone must mount it.
  await until(async () => { expect(await statusOf(p.config.folder)).toMatchObject({ id: p.oldId, state: "running" }); });
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain(">0<"); });
}, 30_000);

it("keeps the selection's wait for a push when a compatible request for another build is read with no slots installed", async () => {
  // Regression: the scan that answers a request while no slot is installed set
  // the selection's wait to slot evidence for any compatible request, so a
  // crashed selection that waited for its next push was reloaded by the next
  // slot event without that push.
  const p = await installed(crashableWorker);
  const started = (): number => p.logs.filter(line => line.includes("WORKER_STARTED")).length;
  await revokeAndHide(p);
  await crash(p);
  const other = await candidateBuild(p, "other");
  await request(p.config.folder, other);
  await until(async () => { expect(await statusOf(p.config.folder)).toMatchObject({ id: other, state: "refused" }); });
  // The shell's own status and response writes wake it for another scan. A
  // compatible request stays pending for activation, so that scan would mount
  // it once a slot is installed; a later refusal replaces it and proves every
  // scan woken so far has finished before the slot appears.
  await settled(p.config.folder, "c".repeat(64));
  const before = started();
  p.events.slotAppeared(p.slot);
  // A later refusal proves the scan queued by the slot event has finished.
  await settled(p.config.folder, "d".repeat(64));
  expect(started()).toBe(before);
  expect(await readCurrent(p.config.folder)).toBe(p.oldId);
}, 30_000);

it("keeps a crashed selection down for its push when a request for another build is refused while slots change", async () => {
  // The restore after a refused request puts back the selection's note only
  // while the selection waits for a push; no extra guard is needed for a
  // request that is not for the selection. Without the restored note the
  // slot events below would reload the selection without its push.
  const p = await installed(crashableWorker);
  const started = (): number => p.logs.filter(line => line.includes("WORKER_STARTED")).length;
  await crash(p);
  const other = await candidateBuild(p, "refused");
  const workerPath = await workerFixture(join(p.config.folder, other, "worker.js"));
  await writeFile(workerPath, `throw new Error('SENTINEL_CANDIDATE_LOAD');\n${await readFile(workerPath, "utf8")}`);
  const held = barrier();
  const release = barrier();
  cleanup.push(() => { release.release(); return Promise.resolve(); });
  fileGate.beforeRead = async path => {
    if (String(path) !== join(p.config.folder, other, "build.json")) return;
    held.release();
    await release.ready;
  };
  await request(p.config.folder, other);
  await held.ready;
  p.events.slotDisappeared(p.slot.slot);
  p.events.slotAppeared(p.slot);
  release.release();
  await until(async () => { expect(await statusOf(p.config.folder)).toMatchObject({ id: other, state: "refused" }); });
  const before = started();
  p.events.slotDisappeared(p.slot.slot);
  p.events.slotAppeared(p.slot);
  await settled(p.config.folder, "d".repeat(64));
  expect(started()).toBe(before);
  expect(await readCurrent(p.config.folder)).toBe(p.oldId);
  // Only the selection's next push mounts it again.
  const next = await request(p.config.folder, p.oldId);
  await until(async () => {
    expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toMatchObject({ id: p.oldId, requestId: next.requestId, state: "running" });
  });
}, 30_000);
