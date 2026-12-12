/** Activation preserves output ownership and finite replay as slots and workers change. */
import { barrier, cleanup, command, fileGate, holdWorker, installed, observeCommands, preparedWorker, svg, until } from "./activation-fixture.js";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { BEAT_MS, IMAGES_PER_SECOND } from "@liquideck/core";
import type { SlotAppearance } from "@liquideck/stream-deck-app";
import { expect, it, vi } from "vitest";
import { readCurrent, readJson, readStatus, type PushRequest, type PushResponse } from "../../src/live/live-folder.js";

/** A terminal failure may be the worker's last delivered message; required outcomes cannot await its continuation. */
it.each([
  ["resolve", "ready"], ["reject", "ready"],
  ["resolve", "blocked"], ["reject", "blocked"],
] as const)("refuses a failed candidate while its SDK image is held, restores state, and ignores its late %s after a later commit (%s continuation)", async (settlement, continuation) => {
  const p = await installed();
  const oldImage = p.images.at(-1)?.image;
  const counter = join(p.root, "src/keys/counter.tsx");
  const original = await readFile(counter, "utf8");
  await writeFile(counter, original.replace("String(taps)", '"FAILED-CANDIDATE"'));
  const worker = await preparedWorker(p);
  // Fault injection is independent of input ownership: before commitment,
  // SDK input belongs to the accepted predecessor. The file is released only
  // once the candidate's real SDK image acknowledgement is held.
  const failCandidate = join(p.root, "fail-candidate");
  await writeFile(worker, `
    import { parentPort as failedPort } from 'node:worker_threads';
    import { access as failAccess } from 'node:fs/promises';
    import { setTimeout as failWait } from 'node:timers/promises';
    void (async () => {
      while (!(await failAccess(${JSON.stringify(failCandidate)}).then(() => true, () => false))) await failWait(1);
      failedPort.postMessage({type:'failed',reason:'SENTINEL_CANDIDATE_FAILURE'});
      if (${JSON.stringify(continuation)} === 'blocked') await new Promise(() => undefined);
      failedPort.postMessage({type:'log',level:'info',line:'FAILURE_DELIVERED'});
    })();
    ${await readFile(worker, "utf8")}`);
  const entered = barrier();
  const held = barrier();
  cleanup.push(() => { held.release(); return Promise.resolve(); });
  p.onImage(image => {
    if (!svg(image).includes("FAILED-CANDIDATE")) return Promise.resolve();
    entered.release(); return held.ready;
  });
  const disposed: { readonly worker: Worker; readonly code: number }[] = [];
  // eslint-disable-next-line @typescript-eslint/unbound-method -- Observe real disposal while preserving the native method's worker receiver.
  const terminate = Worker.prototype.terminate;
  const terminationSpy = vi.spyOn(Worker.prototype, "terminate").mockImplementation(function(this: Worker) {
    return terminate.call(this).then(code => { disposed.push({ worker: this, code }); return code; });
  });
  cleanup.push(() => { terminationSpy.mockRestore(); return Promise.resolve(); });
  const priorStatus = await readStatus(p.config.folder);
  const pushed = command(p.root, ["push", p.module, "--out", p.out]);
  await entered.ready;
  p.events.keyDown(p.slot.slot);
  await writeFile(failCandidate, "fail");
  // Refusal and rollback must complete before this SDK promise settles.
  const result = await pushed;
  const request = JSON.parse(await readFile(join(p.config.folder, "request.json"), "utf8")) as { id: string; at: string };
  const refused = await readStatus(p.config.folder);
  expect(result.code).toBe(1);
  expect(result.stderr).toContain("SENTINEL_CANDIDATE_FAILURE");
  expect(refused?.state).toBe("refused");
  expect(refused?.id).toBe(request.id);
  expect(refused?.at).not.toBe(priorStatus?.at);
  expect(refused !== undefined && refused.at >= request.at).toBe(true);
  expect(refused?.reason).toContain("SENTINEL_CANDIDATE_FAILURE");
  expect(disposed[0]?.worker.threadId).toBe(-1);
  expect(disposed[0]?.code).toBeTypeOf("number");
  expect(await readCurrent(p.config.folder)).toBe(p.oldId);
  expect(p.images.at(-1)?.image).toBe(oldImage);
  p.events.keyDown(p.slot.slot); p.events.keyUp(p.slot.slot);
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain(">2<"); });
  await writeFile(counter, original.replace("String(taps)", '"AFTER-FAILURE"+String(taps)'));
  expect((await command(p.root, ["push", p.module, "--out", p.out])).code).toBe(0);
  const accepted = await readStatus(p.config.folder);
  expect(svg(p.images.at(-1)?.image)).toContain(">AFTER-FAILURE0<");
  const before = [...p.images];
  if (settlement === "resolve") held.release();
  else held.fail(new Error("SENTINEL_LATE_SDK_REJECTION"));
  // A subsequent consumed request crosses the same serialized lifecycle;
  // the old promise cannot publish an acknowledgement for its lost worker.
  expect((await command(p.root, ["push", p.module, "--out", p.out])).code).toBe(0);
  expect((await readStatus(p.config.folder))?.id).toBe(accepted?.id);
  expect((await readStatus(p.config.folder))?.state).toBe("running");
  expect(p.images).toEqual(before);
  if (settlement === "reject") expect(p.logs.some(line => line.includes("SENTINEL_LATE_SDK_REJECTION"))).toBe(true);
  p.events.keyDown(p.slot.slot); p.events.keyUp(p.slot.slot);
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain(">AFTER-FAILURE1<"); });
  expect(p.images.slice(before.length).every(output => svg(output.image).includes("AFTER-FAILURE"))).toBe(true);
  expect((await readStatus(p.config.folder))?.id).toBe(accepted?.id);
}, 30_000);

it("shutdown cancels a candidate's held SDK acknowledgement and finishes before the send settles", async () => {
  const p = await installed();
  const oldImage = p.images.at(-1)?.image;
  const counter = join(p.root, "src/keys/counter.tsx");
  await writeFile(counter, (await readFile(counter, "utf8")).replace("String(taps)", '"CANCELLED"'));
  const entered = barrier();
  const held = barrier();
  cleanup.push(() => { held.release(); return Promise.resolve(); });
  p.onImage(image => {
    if (!svg(image).includes("CANCELLED")) return Promise.resolve();
    entered.release(); return held.ready;
  });
  const pushed = command(p.root, ["push", p.module, "--out", p.out]);
  await entered.ready;
  let stopped = false;
  const stopping = p.shell.stop().then(() => { stopped = true; });
  await until(() => { expect(stopped).toBe(true); });
  await stopping;
  expect((await pushed).code).toBe(1);
  const status = await readStatus(p.config.folder);
  expect(status?.state).toBe("refused");
  expect(await readCurrent(p.config.folder)).toBe(p.oldId);
  expect(p.images.at(-1)?.image).toBe(oldImage);
  const before = [...p.images];
  held.fail(new Error("SENTINEL_AFTER_SHUTDOWN"));
  await until(() => { expect(p.logs.some(line => line.includes("SENTINEL_AFTER_SHUTDOWN"))).toBe(true); });
  expect(await readStatus(p.config.folder)).toEqual(status);
  expect(p.images).toEqual(before);
}, 30_000);

it("paces actual SDK transmission across a held initial acknowledgement, buffered animation and later direct output without waiting for an idle producer", async () => {
  const p = await installed();
  for (let row = 0; row < 4; row += 1) for (let column = 0; column < 9; column += 1) {
    if (row === 0 && column === 0) continue;
    p.events.slotAppeared({ ...p.slot, slot: `key-${String(row)}-${String(column)}`, coordinates: { row, column } });
  }
  for (let dial = 0; dial < 6; dial += 1) {
    p.events.slotAppeared({ ...p.slot, slot: `dial-${String(dial)}`, kind: "dial", coordinates: { row: 0, column: dial } });
  }
  await until(() => { expect(new Set(p.images.map(output => output.slot)).size).toBe(36); });
  await writeFile(p.module, `
    import { STREAM_DECK_PLUS_XL, at, defineDeck, key, page } from '@liquideck/core';
    export default defineDeck({device:STREAM_DECK_PLUS_XL,pages:[page('Home',
      Array.from({length:4},(_,row)=>Array.from({length:9},(_,column)=>at(row,column,key({
        show:()=>({type:'animate',period:500,rotate:[0,360],children:[{type:'text',x:72,y:72,children:['TRANSMITTING']}]})
      })))).flat())]});
  `);
  await observeCommands(await preparedWorker(p));
  let produced = 0;
  p.onLog(line => { if (line.includes("FRAME_PRODUCED")) produced += 1; });
  const first = barrier();
  const held = barrier();
  cleanup.push(() => { held.release(); return Promise.resolve(); });
  let freeAt = 0;
  let worstBacklog = 0;
  let animatedSends = 0;
  let slices = 0;
  /** The emulator's unchanged default FIFO contract, applied at actual SDK invocation time. */
  const record = (): void => {
    const now = performance.now();
    freeAt = Math.max(freeAt, now) + 1_000 / IMAGES_PER_SECOND;
    worstBacklog = Math.max(worstBacklog, freeAt - now);
  };
  p.onImage(image => {
    record();
    if (!svg(image).includes("TRANSMITTING")) return Promise.resolve();
    animatedSends += 1;
    if (animatedSends !== 1) return Promise.resolve();
    first.release();
    return held.ready;
  });
  p.onSliceImage(() => { record(); slices += 1; return Promise.resolve(); });
  const pushed = command(p.root, ["push", p.module, "--out", p.out]);
  await first.ready;
  // Two further real frames must cross the port while the initial SDK send
  // remains unacknowledged. The producer never pauses for activation.
  const initialProduced = produced;
  await until(() => { expect(produced).toBeGreaterThanOrEqual(initialProduced + 72); });
  expect((await readStatus(p.config.folder))?.id).toBe(p.oldId);
  held.release();
  expect((await pushed).code).toBe(0);
  await until(() => { expect(animatedSends).toBeGreaterThanOrEqual(72); });
  expect(slices).toBe(6);
  expect(worstBacklog).toBeLessThanOrEqual(BEAT_MS);
  const ongoing = produced;
  expect((await command(p.root, ["push", p.module, "--out", p.out])).code).toBe(0);
  await until(() => { expect(produced).toBeGreaterThan(ongoing); });
  expect(worstBacklog).toBeLessThanOrEqual(BEAT_MS);
  await p.shell.stop();
  expect(p.pageRequests).toEqual([]);
}, 30_000);

it("keeps queued transmission scoped to the visible page and current generation while preserving requested navigation and final pictures", async () => {
  const p = await installed(undefined, root => writeFile(join(root, "src/deck.ts"), `
    import { STREAM_DECK_PLUS_XL, at, defineDeck, key, page, showPage } from '@liquideck/core';
    import { counter } from './keys/counter.js';
    export default defineDeck({device:STREAM_DECK_PLUS_XL,pages:[
      page('Home',[at(0,0,counter()),at(0,1,key({show:()=>null,tap:showPage('Away')}))]),
      page('Away',[at(0,0,key({show:()=>null}))])
    ]});
  `));
  const visible = new Set([p.slot.slot]);
  const home: SlotAppearance[] = [p.slot];
  for (let row = 0; row < 4; row += 1) for (let column = 0; column < 9; column += 1) {
    if (row === 0 && column === 0) continue;
    const slot = { ...p.slot, slot: `home-${String(row)}-${String(column)}`, coordinates: { row, column } };
    home.push(slot); visible.add(slot.slot); p.events.slotAppeared(slot);
  }
  await until(() => { expect(new Set(p.images.map(output => output.slot)).size).toBe(36); });
  await writeFile(p.module, `
    import { STREAM_DECK_PLUS_XL, at, defineDeck, key, page, showPage } from '@liquideck/core';
    export default defineDeck({device:STREAM_DECK_PLUS_XL,pages:['Home','Away'].map(name=>page(name,
      Array.from({length:4},(_,row)=>Array.from({length:9},(_,column)=>at(row,column,key({
        show:()=>({type:'animate',period:500,rotate:[0,360],children:[{type:'text',x:72,y:72,children:[name]}]}),
        tap:showPage(name==='Home'?'Away':'Home')
      })))).flat()))});
  `);
  await observeCommands(await preparedWorker(p));
  const statusPrepared = barrier();
  const releaseStatus = barrier();
  cleanup.push(() => { releaseStatus.release(); return Promise.resolve(); });
  fileGate.beforeWrite = (path, data) => {
    if (!String(path).includes("status.json.") || typeof data !== "string") return Promise.resolve();
    const record = JSON.parse(data) as { state?: string; id?: string };
    if (record.state !== "running" || record.id === p.oldId) return Promise.resolve();
    statusPrepared.release(); return releaseStatus.ready;
  };
  let produced = 0;
  p.onLog(line => {
    if (line.includes("FRAME_PRODUCED")) produced += 1;
  });
  const hiddenSends: string[] = [];
  const obsoleteSends: string[] = [];
  let finalExposed = false;
  const finalEntered = barrier();
  const finalHeld = barrier();
  cleanup.push(() => { finalHeld.release(); return Promise.resolve(); });
  p.onImage(image => {
    const slot = p.images.at(-1)?.slot ?? "missing slot";
    if (!visible.has(slot)) hiddenSends.push(slot);
    const picture = svg(image);
    if (finalExposed && !picture.includes("FINAL")) obsoleteSends.push(slot);
    if (!picture.includes("FINAL")) return Promise.resolve();
    if (finalExposed) return Promise.resolve();
    finalExposed = true; finalEntered.release(); return finalHeld.ready;
  });
  const away = home.map(slot => ({ ...slot, slot: `away-${slot.slot}`, pageIndex: 1 }));
  p.onPage((_device, index) => {
    expect(index).toBe(1);
    for (const slot of home) { visible.delete(slot.slot); p.events.slotDisappeared(slot.slot); }
    for (const slot of away) { visible.add(slot.slot); p.events.slotAppeared(slot); }
    return Promise.resolve();
  });
  const pushed = command(p.root, ["push", p.module, "--out", p.out]);
  await statusPrepared.ready;
  await until(() => { expect(produced).toBeGreaterThanOrEqual(108); });
  // The pre-acknowledgement press is interpreted by the accepted deck,
  // so exercise a navigation control already present in that deck.
  const navigation = home.find(slot => slot.coordinates?.row === 0 && slot.coordinates.column === 1);
  if (navigation === undefined) throw new Error("The accepted navigation control must have a slot.");
  p.events.keyDown(navigation.slot); p.events.keyUp(navigation.slot);
  await until(() => { expect(p.pageRequests.map(request => request.pageIndex)).toEqual([1]); });
  fileGate.beforeWrite = () => Promise.resolve();
  releaseStatus.release();
  expect((await pushed).code).toBe(0);
  await until(() => {
    for (const slot of away) expect(svg(p.images.findLast(image => image.slot === slot.slot)?.image)).toContain("Away");
  });
  expect(p.pageRequests.map(request => request.pageIndex)).toEqual([1]);
  // Replace the still-animating generation while its pictures can be queued.
  // Its real producer continues after the next generation starts SDK output.
  await writeFile(p.module, `
    import { STREAM_DECK_PLUS_XL, at, defineDeck, key, page } from '@liquideck/core';
    export default defineDeck({device:STREAM_DECK_PLUS_XL,pages:['Home','Away'].map(name=>page(name,
      Array.from({length:4},(_,row)=>Array.from({length:9},(_,column)=>at(row,column,key({
        show:()=>({type:'text',x:72,y:72,children:['FINAL']})
      })))).flat()))});
  `);
  const nextPush = command(p.root, ["push", p.module, "--out", p.out]);
  await finalEntered.ready;
  const retiredProduced = produced;
  await until(() => { expect(produced).toBeGreaterThanOrEqual(retiredProduced + 36); });
  finalHeld.release();
  expect((await nextPush).code).toBe(0);
  for (const slot of away) expect(svg(p.images.findLast(image => image.slot === slot.slot)?.image)).toContain("FINAL");
  expect(hiddenSends).toEqual([]);
  expect(obsoleteSends).toEqual([]);
  expect(p.pageRequests.map(request => request.pageIndex)).toEqual([1]);
  await p.shell.stop();
}, 30_000);

it.each(["reject", "timeout", "double-sdk"] as const)("completes candidate refusal bookkeeping when predecessor restoration will %s, then recovers without obsolete output", async failure => {
  const p = await installed();
  const priorStatus = await readStatus(p.config.folder);
  const counter = join(p.root, "src/keys/counter.tsx");
  const original = await readFile(counter, "utf8");
  const peer = { ...p.slot, slot: "second-key", coordinates: { row: 0, column: 1 } };
  if (failure === "double-sdk") {
    p.events.slotAppeared(peer);
    await until(() => { expect(p.images.some(image => image.slot === peer.slot)).toBe(true); });
  }
  await writeFile(counter, original.replace("String(taps)", '"REJECT"'));
  await preparedWorker(p);
  let restoring = false;
  const restorationEntered = barrier();
  const heldRestore = barrier();
  cleanup.push(() => { heldRestore.release(); return Promise.resolve(); });
  let acknowledgedPicture = p.images.at(-1)?.image;
  let exposed = false;
  p.onImage(image => {
    const primary = p.images.at(-1)?.slot === p.slot.slot;
    // One candidate picture is acknowledged before its second SDK write
    // rejects; the predecessor's repaint then fails independently as well.
    if (failure === "double-sdk" && exposed && !restoring && p.images.at(-1)?.slot === peer.slot) {
      restoring = true; return Promise.reject(new Error("SENTINEL_CANDIDATE_IMAGE_FAILURE"));
    }
    if (svg(image).includes("REJECT")) {
      exposed = true; acknowledgedPicture = image; return Promise.resolve();
    }
    if (!restoring) { if (primary) acknowledgedPicture = image; return Promise.resolve(); }
    restorationEntered.release();
    if (failure !== "timeout") return Promise.reject(new Error("SENTINEL_RESTORE_SEND_FAILURE"));
    return heldRestore.ready.then(() => { acknowledgedPicture = image; });
  });
  fileGate.beforeWrite = (path, data) => {
    if (failure === "double-sdk") return Promise.resolve();
    if (!String(path).includes("status.json.") || typeof data !== "string") return Promise.resolve();
    const record = JSON.parse(data) as { state?: string; id?: string };
    if (record.state !== "running" || record.id === p.oldId) return Promise.resolve();
    restoring = true;
    return Promise.reject(new Error("SENTINEL_CANDIDATE_STATUS_FAILURE"));
  };
  const disposed: Worker[] = [];
  // eslint-disable-next-line @typescript-eslint/unbound-method -- The spy borrows the native method and explicitly preserves each worker's receiver with call().
  const terminate = Worker.prototype.terminate;
  const terminationSpy = vi.spyOn(Worker.prototype, "terminate").mockImplementation(function(this: Worker) {
    return terminate.call(this).then(code => { disposed.push(this); return code; });
  });
  cleanup.push(() => { terminationSpy.mockRestore(); return Promise.resolve(); });
  let replayDeadline: (() => void) | undefined;
  const nativeSetTimeout = globalThis.setTimeout;
  const nativeClearTimeout = globalThis.clearTimeout;
  const timerSpy = vi.spyOn(globalThis, "setTimeout").mockImplementation((fire, ms, ...args) => {
    const timer = nativeSetTimeout(fire, ms, ...args);
    if (failure === "timeout" && restoring && ms === 10_000) {
      // Deliver the existing bounded replay timer after the actual restoration
      // SDK send is held. Its duration and failure callback are unchanged.
      replayDeadline = () => { nativeClearTimeout(timer); fire(...args); };
    }
    return timer;
  });
  cleanup.push(() => { timerSpy.mockRestore(); return Promise.resolve(); });
  const pushed = command(p.root, ["push", p.module, "--out", p.out]);
  await restorationEntered.ready;
  expect(exposed).toBe(true);
  const request = JSON.parse(await readFile(join(p.config.folder, "request.json"), "utf8")) as { id: string; at: string };
  if (failure === "timeout") {
    if (replayDeadline === undefined) throw new Error("Restoration must have an owned 10-second replay deadline");
    replayDeadline();
  }
  const result = await pushed;
  const status = await readStatus(p.config.folder);
  const selected = await readCurrent(p.config.folder);
  const diagnostics = JSON.stringify({ result, status, selected, request, logs: p.logs.slice(-12) });
  expect(result.code, diagnostics).toBe(1);
  expect(selected, diagnostics).toBe(p.oldId);
  expect(status?.state, diagnostics).toBe("refused");
  expect(status?.id, diagnostics).toBe(request.id);
  expect(status?.at, diagnostics).not.toBe(priorStatus?.at);
  expect(status !== undefined && status.at >= request.at, diagnostics).toBe(true);
  const candidateReason = failure === "double-sdk" ? "SENTINEL_CANDIDATE_IMAGE_FAILURE" : "SENTINEL_CANDIDATE_STATUS_FAILURE";
  expect(status?.reason, diagnostics).toContain(candidateReason);
  const restorationReason = failure !== "timeout" ? "SENTINEL_RESTORE_SEND_FAILURE" : "did not answer replayed";
  expect(status?.reason, diagnostics).toContain(restorationReason);
  expect(p.logs.some(line => line.includes(restorationReason)), diagnostics).toBe(true);
  expect(disposed[0]?.threadId, diagnostics).toBe(-1);
  // The recorder has acknowledged the candidate picture; the restoration
  // failed or remains unacknowledged. Refusal must not imply pixels returned.
  expect(svg(acknowledgedPicture)).toContain("REJECT");
  fileGate.beforeWrite = () => Promise.resolve();
  timerSpy.mockRestore();
  restoring = false;
  p.onImage(image => { if (p.images.at(-1)?.slot === p.slot.slot) acknowledgedPicture = image; return Promise.resolve(); });
  await writeFile(counter, original.replace("String(taps)", '"NEXT" + String(taps)'));
  expect((await command(p.root, ["push", p.module, "--out", p.out])).code).toBe(0);
  const recovered = await readStatus(p.config.folder);
  expect(recovered?.state).toBe("running");
  expect(recovered?.id).not.toBe(request.id);
  expect(svg(acknowledgedPicture)).toContain(">NEXT0<");
  const beforeLate = [...p.images];
  if (failure === "timeout") heldRestore.fail(new Error("SENTINEL_LATE_RESTORE_FAILURE"));
  else heldRestore.release();
  p.events.keyDown(p.slot.slot); p.events.keyUp(p.slot.slot);
  await until(() => { expect(svg(acknowledgedPicture)).toContain(">NEXT1<"); });
  expect(p.images.slice(beforeLate.length).every(image => svg(image.image).includes("NEXT"))).toBe(true);
  expect((await readStatus(p.config.folder))?.id).toBe(recovered?.id);
  let stopped = false;
  const stopping = p.shell.stop().then(() => { stopped = true; });
  await until(() => { expect(stopped).toBe(true); });
  await stopping;
}, 30_000);

/** An SDK error can quote slot evidence without observing the installed profile. */
const quotedSlotEvidence = "The installed slot has no valid physical page index or matching profile layout; the deck needs a reinstall.\nThe SDK was reading an archived profile report.";

it.each([
  { kind: "empty diagnostic", candidateError: new Error(""), expected: "" },
  { kind: "absent diagnostic", candidateError: undefined, expected: "" },
  { kind: "whitespace diagnostic", candidateError: new Error("\t \n"), expected: "\t \n\n" },
  { kind: "authored diagnostic", candidateError: new Error("  candidate image rejected \t "), expected: "  candidate image rejected \t \n" },
  { kind: "quoted slot evidence", candidateError: new Error(quotedSlotEvidence), expected: `${quotedSlotEvidence}\n` },
])("preserves shell diagnostics for a candidate refusal with $kind when the predecessor redraw also fails", async ({ candidateError, expected }) => {
  const p = await installed();
  const counter = join(p.root, "src/keys/counter.tsx");
  const original = await readFile(counter, "utf8");
  await writeFile(counter, original.replace("String(taps)", '"CANDIDATE"'));

  // Reject the candidate independently of the predecessor. The visible redraw
  // diagnostic must not stand in for the cause of the original refusal.
  let candidateRejected = false;
  p.onImage(image => {
    if (svg(image).includes(">CANDIDATE<")) {
      candidateRejected = true;
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- The absent rejection value exercises the SDK boundary.
      return Promise.reject(candidateError);
    }
    return candidateRejected ? Promise.reject(new Error("predecessor redraw rejected")) : Promise.resolve();
  });

  const result = await command(p.root, ["push", p.module, "--out", p.out]);
  const request = await readJson<PushRequest>(join(p.config.folder, "request.json"));
  const response = await readJson<PushResponse>(join(p.config.folder, "response.json"));
  const diagnostics = JSON.stringify({ result, request, response, logs: p.logs.slice(-12) });
  expect(result.code, diagnostics).toBe(1);
  expect(response, diagnostics).toMatchObject({ id: request?.id, requestId: request?.requestId, state: "refused" });
  expect(await readCurrent(p.config.folder), diagnostics).toBe(p.oldId);
  const redraw = p.logs.find(line => line.startsWith("The previous deck's redraw could not be confirmed:"));
  expect(redraw, diagnostics).toMatch(/predecessor redraw rejected$/);
  const reason = `${expected}${redraw ?? ""}`;
  expect(response?.reason, diagnostics).toBe(reason);
  const quoted = reason.split("\n").map(line => "  | " + line).join("\n");
  expect(result.stderr, diagnostics).toBe(`${quoted}\nIf the error names a missing generated file under live/, delete that build's folder so push can write it again.\nCheck the LiquiDeck plugin log, fix the cause, then push again.\n`);
  expect(response, diagnostics).toHaveProperty("installAdvice", "none");
}, 30_000);

/** A real 30-second source cadence remains live independently of input and replacement. */
async function pollingCounter(root: string, deferred = false): Promise<void> {
  await writeFile(join(root, "src/keys/counter.tsx"), `
    import { Words, defineSource, key, state } from '@liquideck/core';
    import { access } from 'node:fs/promises';
    import { setTimeout as wait } from 'node:timers/promises';
    const progress = defineSource({name:'progress',cadenceMs:30_000,shape:{n:'integer'},fetch:async()=>{
      ${deferred ? `while (!(await access(${JSON.stringify(join(root, "source-ready"))}).then(()=>true,()=>false))) await wait(1);` : ""}
      console.log('SOURCE_FETCHED');
      return {n:${deferred ? "7" : "1"}};
    }});
    export function counter() {
      const count=state({initial:0,on:{add:(n:number)=>n+1}});
      return key({read:view=>view.state(count)+(view.data(progress).value?.n??1)-1,
        show:n=><Words text={String(n)}/>,tap:count.add()});
    }
  `);
}

/** Observe a real future maintenance timer and output without changing either clock or producer. */
async function observePolling(worker: string, label: string): Promise<void> {
  await writeFile(worker, `
    import { parentPort as pollPort } from 'node:worker_threads';
    const pollPost=pollPort.postMessage.bind(pollPort);
    const pollTimer=globalThis.setTimeout;
    globalThis.setTimeout=(fire,ms,...args)=>{
      const timer=pollTimer(fire,ms,...args);
      if(ms>10_000 && ms<=30_000) pollPost({type:'log',level:'info',line:${JSON.stringify(`${label}_POLL_SCHEDULED`)}});
      return timer;
    };
    pollPort.on('message',message=>{
      if(message.type==='replay') setImmediate(()=>pollPost({type:'log',level:'info',line:'REPLAY_RECEIVED'}));
    });
    pollPort.postMessage=message=>{
      pollPost(message);
      if(message.type==='command' && message.method==='setKeyImage') {
        const picture=Buffer.from(message.args[1].split(',')[1]??'','base64').toString('utf8');
        if(picture.includes('>7<')) pollPost({type:'log',level:'info',line:'RETIRED_SEVEN_PRODUCED'});
      }
    };
    ${await readFile(worker, "utf8")}`);
}

it("redraws current predecessor state after retired source completion even when the candidate exposed no SDK picture", async () => {
  const p = await installed(worker => observePolling(worker, "OLD"), root => pollingCounter(root, true));
  const before = [...p.images];
  const counter = join(p.root, "src/keys/counter.tsx");
  const original = await readFile(counter, "utf8");
  await writeFile(counter, original.replace("String(n)", '"CANDIDATE"'));
  const gate = join(p.root, "release-candidate");
  await holdWorker(await preparedWorker(p), "replayed", gate);
  const held = barrier();
  const progressed = barrier();
  p.onLog(line => {
    if (line.includes("LIFECYCLE_HELD")) held.release();
    if (line.includes("RETIRED_SEVEN_PRODUCED")) progressed.release();
  });
  const previousStatus = await readStatus(p.config.folder);
  const pushed = command(p.root, ["push", p.module, "--out", p.out]);
  await held.ready;
  // The predecessor's real fetch completes and its surface caches the new
  // picture while retired. The shell must discard that obsolete output.
  await writeFile(join(p.root, "source-ready"), "ready");
  await progressed.ready;
  expect(p.images).toEqual(before);
  p.events.slotAppeared({ ...p.slot, slot: "invalid-candidate-slot", pageIndex: undefined });
  await writeFile(gate, "release");
  const result = await pushed;
  const request = JSON.parse(await readFile(join(p.config.folder, "request.json"), "utf8")) as { id: string; at: string };
  const status = await readStatus(p.config.folder);
  const diagnostics = JSON.stringify({ result, status, request, selected: await readCurrent(p.config.folder), pictures: p.images.map(output => svg(output.image)), logs: p.logs });
  expect(result.code, diagnostics).toBe(1);
  expect(await readCurrent(p.config.folder), diagnostics).toBe(p.oldId);
  expect(status?.state, diagnostics).toBe("refused");
  expect(status?.id, diagnostics).toBe(request.id);
  expect(status?.at, diagnostics).not.toBe(previousStatus?.at);
  expect(status !== undefined && status.at >= request.at, diagnostics).toBe(true);
  expect(svg(p.images.at(-1)?.image), diagnostics).toContain(">7<");
  expect(p.images.some(output => svg(output.image).includes("CANDIDATE"))).toBe(false);
  p.events.slotDisappeared("invalid-candidate-slot");
  p.events.keyDown(p.slot.slot); p.events.keyUp(p.slot.slot);
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain(">8<"); });
  await writeFile(counter, original.replace("String(n)", '"NEXT"+String(n)'));
  expect((await command(p.root, ["push", p.module, "--out", p.out])).code).toBe(0);
  const accepted = await readStatus(p.config.folder);
  const settled = p.images.length;
  p.events.keyDown("invalid-candidate-slot"); p.events.keyUp("invalid-candidate-slot");
  p.events.keyDown(p.slot.slot); p.events.keyUp(p.slot.slot);
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain(">NEXT7<"); });
  expect(p.images.slice(settled).every(output => svg(output.image).includes("NEXT"))).toBe(true);
  expect((await readStatus(p.config.folder))?.id).toBe(accepted?.id);
  await p.shell.stop();
}, 30_000);

it.each(["empty", "unpositioned"] as const)("acknowledges %s no-draw replay after pending SDK work, before a future source poll", async kind => {
  const p = await installed(undefined, root => pollingCounter(root));
  const workerPath = await preparedWorker(p);
  await observePolling(workerPath, "RAW");
  const clock = new BigInt64Array(new SharedArrayBuffer(16));
  const worker = new Worker(workerPath, { env: { HOME: join(p.root, "home") }, workerData: { profileName: p.config.profileKey.name, clock: clock.buffer } });
  cleanup.push(() => worker.terminate());
  const mounted = barrier();
  const checkpoint = barrier();
  let maintenance = 0;
  let fetched = 0;
  let replayed = false;
  let stopped = false;
  const commands: { readonly id: number; readonly method: string }[] = [];
  worker.on("message", (message: import("../../src/live/protocol.js").FromWorker) => {
    if (message.type === "time") { Atomics.store(clock, 1, BigInt(Date.now())); Atomics.add(clock, 0, 1n); Atomics.notify(clock, 0); }
    if (message.type === "mounted") mounted.release();
    if (message.type === "replayed") replayed = true;
    if (message.type === "stopped") stopped = true;
    if (message.type === "log" && message.line.includes("RAW_POLL_SCHEDULED")) maintenance += 1;
    if (message.type === "log" && message.line.includes("SOURCE_FETCHED")) fetched += 1;
    if (message.type === "log" && message.line.includes("REPLAY_RECEIVED")) checkpoint.release();
    if (message.type === "command") commands.push(message);
  });
  await mounted.ready;
  worker.postMessage({ type: "event", method: "slotAppeared", args: [p.slot] });
  await until(() => { expect(commands).toHaveLength(1); expect(maintenance).toBeGreaterThan(0); });
  const pending = commands[0];
  if (pending === undefined) throw new Error("The real draw must issue its SDK command.");
  expect(pending.method).toBe("setKeyImage");
  worker.postMessage({ type: "event", method: "slotDisappeared", args: [p.slot.slot] });
  worker.postMessage({ type: "replay", appearances: kind === "empty" ? [] : [{ ...p.slot, coordinates: undefined }] });
  await checkpoint.ready;
  expect(replayed).toBe(false);
  worker.postMessage({ type: "reply", id: pending.id });
  await expect.poll(() => replayed, { timeout: 1_000 }).toBe(true);
  expect(fetched).toBe(1);
  expect(commands).toHaveLength(1);
  worker.postMessage({ type: "stop" });
  await expect.poll(() => stopped, { timeout: 1_000 }).toBe(true);
  await worker.terminate();
  expect(worker.threadId).toBe(-1);
}, 15_000);

it("commits a healthy replacement with no current slots before its 30-second source poll", async () => {
  const p = await installed(undefined, root => pollingCounter(root));
  p.events.slotDisappeared(p.slot.slot);
  const before = [...p.images];
  const counter = join(p.root, "src/keys/counter.tsx");
  const original = await readFile(counter, "utf8");
  await writeFile(counter, original.replace("String(n)", '"EMPTY"+String(n)'));
  const worker = await preparedWorker(p);
  await observePolling(worker, "CANDIDATE");
  const gate = join(p.root, "release-empty-mount");
  await holdWorker(worker, "mounted", gate);
  const settled = barrier();
  p.onLog(line => { if (line.includes("CANDIDATE_POLL_SCHEDULED")) settled.release(); });
  const pushed = command(p.root, ["push", p.module, "--out", p.out]);
  await settled.ready;
  await writeFile(gate, "release");
  const result = await pushed;
  const status = await readStatus(p.config.folder);
  const request = JSON.parse(await readFile(join(p.config.folder, "request.json"), "utf8")) as { id: string; at: string };
  expect(result.code, JSON.stringify({ result, status, logs: p.logs })).toBe(0);
  expect(status?.state).toBe("running");
  expect(status?.id).toBe(await readCurrent(p.config.folder));
  expect(status?.id).toBe(request.id);
  expect(status !== undefined && status.at >= request.at).toBe(true);
  expect(status?.id).not.toBe(p.oldId);
  expect(p.images).toEqual(before);
  p.events.slotAppeared(p.slot);
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain(">EMPTY0<"); });
  p.events.keyDown(p.slot.slot); p.events.keyUp(p.slot.slot);
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain(">EMPTY1<"); });
  await writeFile(counter, original.replace("String(n)", '"LATER"+String(n)'));
  expect((await command(p.root, ["push", p.module, "--out", p.out])).code).toBe(0);
  await p.shell.stop();
}, 30_000);

it("finishes refusal restoration with no current slots before the predecessor's future poll", async () => {
  const p = await installed(worker => observePolling(worker, "OLD"), root => pollingCounter(root));
  await until(() => { expect(p.logs.some(line => line.includes("OLD_POLL_SCHEDULED"))).toBe(true); });
  const counter = join(p.root, "src/keys/counter.tsx");
  const original = await readFile(counter, "utf8");
  await writeFile(counter, original.replace("String(n)", '"REFUSED"'));
  const entered = barrier();
  const failStatus = barrier();
  cleanup.push(() => { failStatus.release(); return Promise.resolve(); });
  fileGate.beforeWrite = async (path, data) => {
    if (!String(path).includes("status.json.") || typeof data !== "string") return;
    const record = JSON.parse(data) as { state?: string; id?: string };
    if (record.state !== "running" || record.id === p.oldId) return;
    entered.release();
    await failStatus.ready;
    throw new Error("SENTINEL_EMPTY_RESTORATION_REFUSAL");
  };
  const pushed = command(p.root, ["push", p.module, "--out", p.out]);
  await entered.ready;
  expect(svg(p.images.at(-1)?.image)).toContain("REFUSED");
  p.events.slotDisappeared(p.slot.slot);
  const before = [...p.images];
  const request = JSON.parse(await readFile(join(p.config.folder, "request.json"), "utf8")) as { id: string; at: string };
  failStatus.release();
  const result = await pushed;
  const status = await readStatus(p.config.folder);
  const diagnostics = JSON.stringify({ result, status, selected: await readCurrent(p.config.folder), logs: p.logs });
  expect(result.code, diagnostics).toBe(1);
  expect(await readCurrent(p.config.folder), diagnostics).toBe(p.oldId);
  expect(status?.id, diagnostics).toBe(request.id);
  expect(status?.state, diagnostics).toBe("refused");
  expect(status?.reason, diagnostics).toBe("SENTINEL_EMPTY_RESTORATION_REFUSAL");
  expect(status !== undefined && status.at >= request.at, diagnostics).toBe(true);
  expect(p.images).toEqual(before);
  fileGate.beforeWrite = () => Promise.resolve();
  p.events.slotAppeared(p.slot);
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain(">1<"); });
  p.events.keyDown(p.slot.slot); p.events.keyUp(p.slot.slot);
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain(">2<"); });
  await writeFile(counter, original.replace("String(n)", '"RECOVERED"+String(n)'));
  expect((await command(p.root, ["push", p.module, "--out", p.out])).code).toBe(0);
  expect(svg(p.images.at(-1)?.image)).toContain(">RECOVERED0<");
  const accepted = await readStatus(p.config.folder);
  const beforeInput = p.images.length;
  p.events.keyDown(p.slot.slot); p.events.keyUp(p.slot.slot);
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain(">RECOVERED1<"); });
  expect(p.images.slice(beforeInput).every(output => svg(output.image).includes("RECOVERED"))).toBe(true);
  expect((await readStatus(p.config.folder))?.id).toBe(accepted?.id);
  await p.shell.stop();
}, 30_000);

/** Two physical pages give replacement appearances distinct semantic pictures and live input state. */
function appearanceDeck(final = false): string {
  return `
    import { STREAM_DECK_PLUS_XL, at, defineDeck, key, page, showPage, state } from '@liquideck/core';
    const tile=(label:string)=>{
      const count=state({initial:0,on:{add:(n:number)=>n+1}});
      return key({read:view=>view.state(count),show:n=>({type:'text',x:72,y:72,children:[label+String(n)]}),tap:count.add()});
    };
    export default defineDeck({device:STREAM_DECK_PLUS_XL,pages:['Home','Away'].map((name,index)=>page(name,[
      at(0,0,key({show:()=>({type:'text',x:72,y:72,children:['${final ? "FINAL" : "FIRST"}']}),tap:showPage(index===0?'Away':'Home')})),
      at(0,1,tile(${final ? "'FINAL'" : "index===0?'OLD':'AWAY'"})),
      at(0,2,tile('${final ? "FINAL" : "CURRENT"}'))
    ]))});
  `;
}

it.each(["coordinates", "page"] as const)("never grants an old staged picture the authority of a same-id replacement %s appearance", async changed => {
  const p = await installed(undefined, root => writeFile(join(root, "src/deck.ts"), `
    import { STREAM_DECK_PLUS_XL, at, defineDeck, page } from '@liquideck/core';
    import { counter } from './keys/counter.js';
    export default defineDeck({device:STREAM_DECK_PLUS_XL,pages:[page('Home',[at(0,0,counter())]),page('Away',[at(0,0,counter())])]});
  `));
  const original: SlotAppearance = { ...p.slot, slot: "reused-target", coordinates: { row: 0, column: 1 } };
  p.events.slotAppeared(original);
  await until(() => { expect(p.images.some(output => output.slot === original.slot)).toBe(true); });
  await writeFile(p.module, appearanceDeck());
  const first = barrier();
  const releaseFirst = barrier();
  cleanup.push(() => { releaseFirst.release(); return Promise.resolve(); });
  let held = false;
  const replacement: SlotAppearance = changed === "coordinates"
    ? { ...original, coordinates: { row: 0, column: 2 } }
    : { ...original, pageIndex: 1 };
  let replaced = false;
  let recording = true;
  const provenance: { readonly picture: string; readonly appearance: SlotAppearance }[] = [];
  p.onImage(image => {
    const slot = p.images.at(-1)?.slot;
    if (recording && slot === original.slot && replaced) provenance.push({ picture: svg(image), appearance: replacement });
    if (slot !== p.slot.slot || !svg(image).includes("FIRST") || held) return Promise.resolve();
    // Replace the target inside the first actual SDK invocation, before any
    // later admission callback can rebind the already-staged OLD picture.
    held = true;
    replaced = true;
    p.events.slotDisappeared(original.slot);
    p.events.slotAppeared(replacement);
    first.release(); return releaseFirst.ready;
  });
  const pushed = command(p.root, ["push", p.module, "--out", p.out]);
  cleanup.push(async () => { releaseFirst.release(); await pushed; });
  await first.ready;
  // The first SDK result is still held, and the remaining staged picture
  // addressed OLD at (0,1) on page 0 before that slot id was replaced.
  releaseFirst.release();
  const result = await pushed;
  const correct = changed === "coordinates" ? "CURRENT" : "AWAY";
  const diagnostics = JSON.stringify({ result, replacement, provenance, status: await readStatus(p.config.folder) });
  expect(result.code, diagnostics).toBe(0);
  expect(provenance.length, diagnostics).toBeGreaterThan(0);
  expect(provenance.every(call => call.appearance === replacement && call.picture.includes(`>${correct}0<`)), diagnostics).toBe(true);
  expect(svg(p.images.findLast(output => output.slot === original.slot)?.image)).toContain(`>${correct}0<`);
  const accepted = await readStatus(p.config.folder);
  expect(accepted?.state).toBe("running");
  expect(accepted?.id).toBe(await readCurrent(p.config.folder));
  expect(p.pageRequests).toEqual([]);
  recording = false;
  p.events.keyDown(original.slot); p.events.keyUp(original.slot);
  await until(() => { expect(svg(p.images.findLast(output => output.slot === original.slot)?.image)).toContain(`>${correct}1<`); });
  const nextPage = changed === "coordinates" ? 1 : 0;
  p.onPage((_device, index) => {
    expect(index).toBe(nextPage);
    p.events.slotDisappeared(p.slot.slot); p.events.slotDisappeared(original.slot);
    p.events.slotAppeared({ ...p.slot, pageIndex: index });
    p.events.slotAppeared({ ...replacement, slot: original.slot, kind: "key", deviceId: "sentinel", pageIndex: index });
    return Promise.resolve();
  });
  p.events.keyDown(p.slot.slot); p.events.keyUp(p.slot.slot);
  await until(() => { expect(p.pageRequests.map(request => request.pageIndex)).toEqual([nextPage]); });
  await writeFile(p.module, appearanceDeck(true));
  expect((await command(p.root, ["push", p.module, "--out", p.out])).code).toBe(0);
  const beforeInput = p.images.length;
  p.events.keyDown(original.slot); p.events.keyUp(original.slot);
  await until(() => { expect(svg(p.images.findLast(output => output.slot === original.slot)?.image)).toContain(">FINAL1<"); });
  expect(p.images.slice(beforeInput).every(output => svg(output.image).includes("FINAL"))).toBe(true);
  let stopped = false;
  const stopping = p.shell.stop().then(() => { stopped = true; });
  await until(() => { expect(stopped).toBe(true); });
  await stopping;
}, 30_000);

/** A full finite frame has 36 visible keys and six owned physical slice clears. */
function batchDeck(label: string, moving: boolean): string {
  return `
    import { STREAM_DECK_PLUS_XL, at, defineDeck, key, page, state } from '@liquideck/core';
    const tile=()=>{
      const count=state({initial:0,on:{add:(n:number)=>n+1}});
      return key({read:view=>view.state(count),show:n=>(${moving
        ? "{type:'animate',period:500,rotate:[0,360],children:[{type:'text',x:72,y:72,children:['"+label+"'+String(n)]}]}"
        : "{type:'text',x:72,y:72,children:['"+label+"'+String(n)]}"}),tap:count.add()});
    };
    export default defineDeck({device:STREAM_DECK_PLUS_XL,pages:[page('Home',
      Array.from({length:4},(_,row)=>Array.from({length:9},(_,column)=>at(row,column,tile()))).flat())]});
  `;
}

/** Establish a complete real slot cache before replacing it with a moving producer. */
async function fullBatch() {
  const p = await installed();
  let slices = 0;
  p.onSliceImage(() => { slices += 1; return Promise.resolve(); });
  for (let row = 0; row < 4; row += 1) for (let column = 0; column < 9; column += 1) {
    if (row !== 0 || column !== 0) p.events.slotAppeared({ ...p.slot, slot: `batch-${String(row)}-${String(column)}`, coordinates: { row, column } });
  }
  for (let column = 0; column < 6; column += 1) p.events.slotAppeared({ ...p.slot, slot: `batch-dial-${String(column)}`, kind: "dial", coordinates: { row: 0, column } });
  await until(() => { expect(new Set(p.images.map(output => output.slot)).size).toBe(36); expect(slices).toBe(6); });
  await writeFile(p.module, batchDeck("BATCH", true));
  await observeCommands(await preparedWorker(p));
  return p;
}

it.each(["commit", "reject", "shutdown"] as const)("admits all 42 finite replay pictures through normal pacing before SDK settlement, then owns %s and late results", async outcome => {
  const p = await fullBatch();
  const held: { readonly slot: string; readonly kind: string; readonly gate: ReturnType<typeof barrier> }[] = [];
  let collecting = true;
  let produced = 0;
  let freeAt = 0;
  let worstBacklog = 0;
  p.onLog(line => { if (line.includes("FRAME_PRODUCED")) produced += 1; });
  /** Measure the unchanged FIFO budget at actual SDK invocation, including buffered and later output. */
  const record = (): void => {
    const now = performance.now();
    freeAt = Math.max(freeAt, now) + 1_000 / IMAGES_PER_SECOND;
    worstBacklog = Math.max(worstBacklog, freeAt - now);
  };
  /** Every real invocation retains its own independently controlled SDK result. */
  const hold = (slot: string, kind: string): Promise<void> => {
    record();
    if (!collecting) return Promise.resolve();
    const gate = barrier(); held.push({ slot, kind, gate }); return gate.ready;
  };
  p.onImage(image => svg(image).includes("BATCH") ? hold(p.images.at(-1)?.slot ?? "missing", "key") : Promise.resolve());
  p.onSliceImage(slot => hold(slot, "slice"));
  const pushed = command(p.root, ["push", p.module, "--out", p.out]);
  cleanup.push(async () => { collecting = false; for (const entry of held) entry.gate.release(); await pushed; });
  // The native CLI builds, analyzes and describes a fresh candidate before
  // producing its first frame. Construction has its own budget; the two-second
  // admission bound below still detects a stalled queue once output exists.
  await expect.poll(() => produced, { timeout: 15_000 }).toBeGreaterThan(0);
  // No SDK acknowledgement has been released. Queue admission must not be
  // serialized behind those results, nor may pacing be bypassed to finish.
  await expect.poll(() => held.length, { timeout: 2_000 }).toBe(42);
  expect(held.filter(entry => entry.kind === "key")).toHaveLength(36);
  expect(held.filter(entry => entry.kind === "slice")).toHaveLength(6);
  expect(new Set(held.map(entry => entry.slot)).size).toBe(42);
  expect(worstBacklog).toBeLessThanOrEqual(BEAT_MS);
  expect((await readStatus(p.config.folder))?.id).toBe(p.oldId);
  const initialProduced = produced;
  await expect.poll(() => produced, { timeout: 2_000 }).toBeGreaterThanOrEqual(initialProduced + 72);
  collecting = false;
  if (outcome === "commit") {
    for (const entry of held.slice(0, -1)) entry.gate.release();
    const laterFrame = produced;
    await expect.poll(() => produced, { timeout: 1_000 }).toBeGreaterThan(laterFrame);
    expect((await readStatus(p.config.folder))?.id).toBe(p.oldId);
    held.at(-1)?.gate.release();
    expect((await pushed).code).toBe(0);
    expect((await readStatus(p.config.folder))?.state).toBe("running");
    // Ordinary animation remains active while another matching push answers.
    expect((await command(p.root, ["push", p.module, "--out", p.out])).code).toBe(0);
    expect(worstBacklog).toBeLessThanOrEqual(BEAT_MS);
  } else {
    let stopped = false;
    const stopping = outcome === "shutdown" ? p.shell.stop().then(() => { stopped = true; }) : undefined;
    if (outcome === "reject") held[0]?.gate.fail(new Error("SENTINEL_BATCH_SDK_FAILURE"));
    let answered = false;
    const answering = pushed.then(result => { answered = true; return result; });
    await expect.poll(() => answered, { timeout: 2_000 }).toBe(true);
    expect((await answering).code).toBe(1);
    expect(await readCurrent(p.config.folder)).toBe(p.oldId);
    expect((await readStatus(p.config.folder))?.state).toBe("refused");
    if (outcome === "reject") expect((await readStatus(p.config.folder))?.reason).toContain("SENTINEL_BATCH_SDK_FAILURE");
    if (stopping !== undefined) {
      await until(() => { expect(stopped).toBe(true); });
      await stopping;
    }
  }
  if (outcome !== "shutdown") {
    await writeFile(p.module, batchDeck("RECOVERED", false));
    expect((await command(p.root, ["push", p.module, "--out", p.out])).code).toBe(0);
    expect(svg(p.images.at(-1)?.image)).toContain(">RECOVERED0<");
    p.events.keyDown(p.slot.slot); p.events.keyUp(p.slot.slot);
    await until(() => { expect(svg(p.images.findLast(output => output.slot === p.slot.slot)?.image)).toContain(">RECOVERED1<"); });
  }
  const settledStatus = await readStatus(p.config.folder);
  const beforeLate = [...p.images];
  if (outcome !== "commit") {
    held.at(-1)?.gate.fail(new Error("SENTINEL_LATE_BATCH_FAILURE"));
    for (const entry of held.slice(0, -1)) entry.gate.release();
    await until(() => { expect(p.logs.some(line => line.includes("SENTINEL_LATE_BATCH_FAILURE"))).toBe(true); });
    expect(p.images).toEqual(beforeLate);
    expect(await readStatus(p.config.folder)).toEqual(settledStatus);
  }
  let stopped = false;
  const stopping = p.shell.stop().then(() => { stopped = true; });
  await until(() => { expect(stopped).toBe(true); });
  await stopping;
}, 30_000);
