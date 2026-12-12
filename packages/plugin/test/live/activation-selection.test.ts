/** Activation reconciles stored selection and pending push requests with installed slots. */
import { barrier, candidateBuild, cleanup, crash, crashWhileBusy, crashableWorker, fileGate, holdWorker, installed, replayDroppingWorker, request, revokeAndHide, settled, statusOf, svg, until, workerFixture } from "./activation-fixture.js";
import { randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { readCurrent, readJson, writeCurrent, writeJson, type PushRequest, type PushResponse } from "../../src/live/live-folder.js";
import { ownDeadlines } from "./owned-deadlines.js";

it("keeps a deck that failed to load down across slot changes until the next push", async () => {
  const p = await installed(crashableWorker);
  const started = (): number => p.logs.filter(line => line.includes("WORKER_STARTED")).length;
  await crash(p);
  await writeFile(join(p.root, "crash-trigger"), "fail-load");
  const failed = await request(p.config.folder, p.oldId);
  await until(async () => {
    const response = await readJson<PushResponse>(join(p.config.folder, "response.json"));
    expect(response).toMatchObject({ id: p.oldId, requestId: failed.requestId, state: "refused" });
    expect(response?.reason).toContain("SENTINEL_LOAD_FAILURE");
  });
  expect(started()).toBe(2);
  await writeFile(join(p.root, "crash-trigger"), "calm");
  p.events.slotDisappeared(p.slot.slot);
  p.events.slotAppeared(p.slot);
  await settled(p.config.folder, "f".repeat(64));
  expect(started()).toBe(2);
  const next = await request(p.config.folder, p.oldId);
  await until(async () => {
    expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toMatchObject({ id: p.oldId, requestId: next.requestId, state: "running" });
  });
  expect(started()).toBe(3);
}, 30_000);

it("mounts the selected build once the transient incompatible slot that refused it is gone, with no deck to restore", async () => {
  const p = await installed(crashableWorker);
  await crash(p);
  const gate = join(p.root, "release-mounted");
  cleanup.push(() => writeFile(gate, "release"));
  await holdWorker(join(p.config.folder, p.oldId, "worker.js"), "mounted", gate);
  const held = barrier();
  p.onLog(line => { if (line.includes("LIFECYCLE_HELD")) held.release(); });
  const attempt = await request(p.config.folder, p.oldId);
  await held.ready;
  p.events.slotAppeared({ ...p.slot, slot: "invalid-key", coordinates: { row: 0, column: 1 }, pageIndex: undefined });
  p.events.slotDisappeared("invalid-key");
  await writeFile(gate, "release");
  // The push keeps its refusal; no later slot event arrives, yet the now
  // compatible cache must earn its own mount instead of staying refused.
  await until(async () => {
    expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toMatchObject({ id: p.oldId, requestId: attempt.requestId, state: "refused" });
    expect(await statusOf(p.config.folder)).toMatchObject({ id: p.oldId, state: "running" });
  });
  p.events.keyDown(p.slot.slot);
  p.events.keyUp(p.slot.slot);
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain(">1<"); });
}, 30_000);

it("reselects a crashed deck when its removed live folder is restored and installed slots return", async () => {
  const p = await installed(crashableWorker);
  const started = (): number => p.logs.filter(line => line.includes("WORKER_STARTED")).length;
  await revokeAndHide(p);
  await crash(p);
  const parked = `${p.config.folder}.parked`;
  await rename(p.config.folder, parked);
  await until(() => { expect(p.logs.some(line => line.includes("can't find its deck"))).toBe(true); });
  await rename(parked, p.config.folder);
  await until(async () => {
    const status = await statusOf(p.config.folder);
    expect(status).toMatchObject({ id: p.oldId, state: "refused" });
    expect(status?.reason).toMatch(/No installed slots/);
  });
  p.events.slotAppeared(p.slot);
  await until(async () => { expect(await statusOf(p.config.folder)).toMatchObject({ id: p.oldId, state: "running" }); });
  expect(started()).toBe(2);
}, 30_000);

it("keeps a deck whose redraw failed after a refused push down when installed slots return", async () => {
  const p = await installed(replayDroppingWorker);
  const started = (): number => p.logs.filter(line => line.includes("WORKER_STARTED")).length;
  const candidateId = await candidateBuild(p, "CANDIDATE");
  const waits = ownDeadlines(10_000, cleanup);
  const gate = join(p.root, "release-mounted");
  cleanup.push(() => writeFile(gate, "release"));
  // Holding the candidate's replay means the predecessor is already retired.
  await holdWorker(join(p.config.folder, candidateId, "worker.js"), "replayed", gate);
  const held = barrier();
  p.onLog(line => { if (line.includes("LIFECYCLE_HELD")) held.release(); });
  await request(p.config.folder, candidateId, true);
  await writeCurrent(p.config.folder, candidateId);
  await held.ready;
  // The candidate is refused for slot evidence, and every slot is gone. The
  // restored predecessor then never confirms its redraw.
  p.events.slotAppeared({ ...p.slot, slot: "invalid-key", coordinates: { row: 0, column: 1 }, pageIndex: undefined });
  p.events.slotDisappeared("invalid-key");
  p.events.slotDisappeared(p.slot.slot);
  await writeFile(join(p.root, "replay-trigger"), "drop");
  await writeFile(gate, "release");
  // The candidate's own bounded waits and then the restored predecessor's
  // redraw wait come due in turn; deliver each as it is scheduled rather than
  // waiting ten real seconds for it.
  await until(async () => {
    waits.expire();
    expect((await statusOf(p.config.folder))?.reason).toMatch(/redraw could not be confirmed/);
  });
  await writeFile(join(p.root, "replay-trigger"), "pass");
  expect(await readCurrent(p.config.folder)).toBe(p.oldId);
  await settled(p.config.folder, "e".repeat(64));
  p.events.slotAppeared(p.slot);
  await settled(p.config.folder, "f".repeat(64));
  expect(started()).toBe(1);
  const next = await request(p.config.folder, p.oldId);
  await until(async () => {
    expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toMatchObject({ id: p.oldId, requestId: next.requestId, state: "running" });
  });
  expect(started()).toBe(2);
}, 90_000);

it("does not reacknowledge a deck whose profile a push already reconfirmed after the fault was raised", async () => {
  const p = await installed();
  const running: string[] = [];
  let armed = false;
  const held = barrier();
  const release = barrier();
  cleanup.push(() => { release.release(); return Promise.resolve(); });
  fileGate.beforeWrite = (path, data) => {
    if (String(path).startsWith(join(p.config.folder, "status.json.")) && typeof data === "string") {
      const status = JSON.parse(data) as { id: string; state: string; at: string };
      if (status.state === "running") running.push(status.at);
    }
    return Promise.resolve();
  };
  // Hold the request's scan after its fault check, before it reads the request.
  fileGate.beforeRead = async path => {
    if (!armed || String(path) !== join(p.config.folder, "request.json")) return;
    armed = false;
    held.release();
    await release.ready;
  };
  armed = true;
  const unchanged = await request(p.config.folder, p.oldId);
  await held.ready;
  // A transient incompatible slot raises a profile fault for the next scan.
  p.events.slotAppeared({ ...p.slot, slot: "invalid-key", coordinates: { row: 0, column: 1 }, pageIndex: undefined });
  p.events.slotDisappeared("invalid-key");
  release.release();
  await until(async () => {
    expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toMatchObject({ id: p.oldId, requestId: unchanged.requestId, state: "running" });
  });
  await settled(p.config.folder, "f".repeat(64));
  // The push's own acknowledgement reconfirmed the compatible cache; the
  // queued fault scan finds nothing left to acknowledge.
  expect(running).toHaveLength(1);
}, 30_000);

it("handles a request first observed after a selection refusal and mounts once slots appear", async () => {
  const p = await installed(crashableWorker);
  await revokeAndHide(p);
  await crash(p);
  const candidateId = await candidateBuild(p, "CANDIDATE");
  // Count only refusals that follow every scan already queued.
  await settled(p.config.folder, "e".repeat(64));
  await rm(join(p.config.folder, "request.json"));
  const mark = p.logs.length;
  // An independent selection can be refused before a request is visible.
  const at = new Date().toISOString();
  const requestId = randomUUID();
  await writeCurrent(p.config.folder, candidateId);
  await until(async () => { expect(await statusOf(p.config.folder)).toMatchObject({ id: candidateId, state: "refused" }); });
  await writeJson(join(p.config.folder, "request.json"), { id: candidateId, requestId, select: false, at } satisfies PushRequest);
  await until(async () => {
    const response = await readJson<PushResponse>(join(p.config.folder, "response.json"));
    expect(response).toMatchObject({ id: candidateId, requestId, state: "refused" });
    expect(response?.reason).toMatch(/No installed slots/);
  });
  // A selection outcome without an observed request cannot identify a later
  // producer, so the shell handles that request independently.
  await settled(p.config.folder, "f".repeat(64));
  expect(p.logs.slice(mark).filter(line => line.includes("No installed slots"))).toHaveLength(2);
  // The new selection lifted the crashed deck's wait for a push, so
  // installed slots alone now mount it.
  p.events.slotAppeared(p.slot);
  await until(async () => { expect(await statusOf(p.config.folder)).toMatchObject({ id: candidateId, state: "running" }); });
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain("CANDIDATE"); });
}, 30_000);

it("answers a request published while the same scan was mounting its build", async () => {
  const p = await installed();
  const candidateId = await candidateBuild(p, "CANDIDATE");
  // Publish a request while the selection's acknowledgement is in progress.
  const at = new Date().toISOString();
  const requestId = randomUUID();
  let acknowledging = false;
  let reads = 0;
  fileGate.beforeWrite = (path, data) => {
    if (String(path).startsWith(join(p.config.folder, "status.json.")) && typeof data === "string") {
      const status = JSON.parse(data) as { id: string; state: string };
      if (status.id === candidateId && status.state === "running") acknowledging = true;
    }
    return Promise.resolve();
  };
  fileGate.beforeRead = async path => {
    if (!acknowledging || String(path) !== join(p.config.folder, "request.json")) return;
    reads += 1;
    // The acknowledgement's own answer found no request. Publish it before
    // the same scan reads requests after mounting.
    if (reads === 2) await writeJson(join(p.config.folder, "request.json"), { id: candidateId, requestId, select: false, at } satisfies PushRequest);
  };
  await writeCurrent(p.config.folder, candidateId);
  await until(async () => {
    expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toMatchObject({ id: candidateId, requestId, state: "running" });
  });
  expect(reads).toBeGreaterThanOrEqual(2);
}, 30_000);

it("never answers a request with an outcome older than that request", async () => {
  const p = await installed();
  const responses: { readonly at: string; readonly requestId: string }[] = [];
  let newer: PushRequest | undefined;
  fileGate.beforeWrite = async (path, data) => {
    if (typeof data !== "string") return;
    if (String(path).startsWith(join(p.config.folder, "response.json."))) responses.push(JSON.parse(data) as { at: string; requestId: string });
    if (newer !== undefined || !String(path).startsWith(join(p.config.folder, "status.json."))) return;
    const status = JSON.parse(data) as { id: string; state: string; at: string };
    if (status.id !== p.oldId || status.state !== "refused") return;
    // A producer publishes a strictly newer request for the same build while
    // this older refusal is still being written.
    while (new Date().toISOString() <= status.at) await new Promise(resolve => setImmediate(resolve));
    newer = { id: p.oldId, requestId: randomUUID(), select: false, at: new Date().toISOString() };
    await writeJson(join(p.config.folder, "request.json"), newer);
  };
  p.events.slotAppeared({ ...p.slot, slot: "invalid-key", coordinates: { row: 0, column: 1 }, pageIndex: undefined });
  // The newer request is answered by its own, later refusal.
  await until(async () => {
    expect(newer).toBeDefined();
    expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toMatchObject({ id: p.oldId, requestId: newer?.requestId, state: "refused" });
  });
  expect(responses.length).toBeGreaterThan(0);
  for (const response of responses.filter(value => value.requestId === newer?.requestId)) expect(response.at >= (newer?.at ?? "~")).toBe(true);
}, 30_000);

it("refuses a compatible push before installed slots once, later scans keep that answer, and the push mounts once slots appear", async () => {
  const p = await installed(crashableWorker);
  const started = (): number => p.logs.filter(line => line.includes("WORKER_STARTED")).length;
  const mark = p.logs.length;
  await revokeAndHide(p);
  await crash(p);
  const pending = await request(p.config.folder, p.oldId);
  await until(async () => {
    const response = await readJson<PushResponse>(join(p.config.folder, "response.json"));
    expect(response).toMatchObject({ id: p.oldId, requestId: pending.requestId, state: "refused" });
    expect(response?.reason).toMatch(/No installed slots/);
  });
  // The compatible push now waits for slots, so any slot change rescans it.
  p.events.slotDisappeared("never-appeared");
  await settled(p.config.folder, "f".repeat(64));
  expect(p.logs.slice(mark).filter(line => line.includes("No installed slots"))).toHaveLength(1);
  expect(started()).toBe(1);
  // The crash left the deck down until a push; this push lifted that, so
  // installed slots alone now mount it.
  p.events.slotAppeared(p.slot);
  await until(async () => { expect(await statusOf(p.config.folder)).toMatchObject({ id: p.oldId, state: "running" }); });
  expect(started()).toBe(2);
  p.events.keyDown(p.slot.slot);
  p.events.keyUp(p.slot.slot);
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain(">1<"); });
}, 30_000);

it.each(["still present", "already gone"] as const)("keeps a deck that crashed while its replacement mounted down after the replacement is refused for an incompatible slot %s at refusal", async when => {
  const p = await installed(crashableWorker);
  const started = (): number => p.logs.filter(line => line.includes("WORKER_STARTED")).length;
  const candidateId = await candidateBuild(p, "CANDIDATE");
  const gate = join(p.root, "release-mounted");
  cleanup.push(() => writeFile(gate, "release"));
  await holdWorker(join(p.config.folder, candidateId, "worker.js"), "mounted", gate);
  const held = barrier();
  p.onLog(line => { if (line.includes("LIFECYCLE_HELD")) held.release(); });
  const pushed = await request(p.config.folder, candidateId, true);
  await writeCurrent(p.config.folder, candidateId);
  await held.ready;
  // The accepted deck crashes while the replacement still awaits mounted,
  // and an incompatible slot then refuses the replacement.
  await crashWhileBusy(p);
  p.events.slotAppeared({ ...p.slot, slot: "invalid-key", coordinates: { row: 0, column: 1 }, pageIndex: undefined });
  if (when === "already gone") p.events.slotDisappeared("invalid-key");
  await writeFile(gate, "release");
  await until(async () => {
    expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toMatchObject({ id: candidateId, requestId: pushed.requestId, state: "refused" });
  });
  // The same scan then reports the crash. No sentinel request is used here:
  // an absent build's refusal would itself leave the selection down.
  await until(() => { expect(p.logs).toContain("SENTINEL_CRASH"); });
  expect(await readCurrent(p.config.folder)).toBe(p.oldId);
  // Slot changes alone, including the end of the refusing slot and a page
  // flip, never remount the build that crashed.
  if (when === "still present") p.events.slotDisappeared("invalid-key");
  p.events.slotDisappeared(p.slot.slot);
  p.events.slotAppeared(p.slot);
  await settled(p.config.folder, "f".repeat(64));
  expect(started()).toBe(1);
  // The next push of the selected build is what mounts a fresh worker.
  const next = await request(p.config.folder, p.oldId);
  await until(async () => {
    expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toMatchObject({ id: p.oldId, requestId: next.requestId, state: "running" });
  });
  expect(started()).toBe(2);
}, 60_000);

it("mounts a compatible push made after a crash once the incompatible slot that refused it is gone", async () => {
  const p = await installed(crashableWorker);
  await crash(p);
  p.events.slotAppeared({ ...p.slot, slot: "invalid-key", coordinates: { row: 0, column: 1 }, pageIndex: undefined });
  const candidateId = await candidateBuild(p, "CANDIDATE");
  await writeCurrent(p.config.folder, candidateId);
  const pushed = await request(p.config.folder, candidateId);
  await until(async () => {
    const response = await readJson<PushResponse>(join(p.config.folder, "response.json"));
    expect(response).toMatchObject({ id: candidateId, requestId: pushed.requestId, state: "refused" });
    expect(response?.reason).toMatch(/matching profile layout/);
  });
  // This push was refused only for slot evidence, so the slot change mounts it.
  p.events.slotDisappeared("invalid-key");
  await until(async () => { expect(await statusOf(p.config.folder)).toMatchObject({ id: candidateId, state: "running" }); });
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain("CANDIDATE"); });
}, 30_000);

it("reacknowledges the accepted deck without a push after a replacement that saw a transient incompatible slot fails to load", async () => {
  const p = await installed();
  const candidateId = await candidateBuild(p, "CANDIDATE");
  const worker = await workerFixture(join(p.config.folder, candidateId, "worker.js"));
  const gate = join(p.root, "release-load");
  cleanup.push(() => writeFile(gate, "release"));
  // The replacement starts, waits for the gate and then fails to load.
  await writeFile(worker, `
    import { parentPort as loadPort } from 'node:worker_threads';
    import { access as loadAccess } from 'node:fs/promises';
    import { setTimeout as loadWait } from 'node:timers/promises';
    loadPort.postMessage({ type: 'log', level: 'info', line: 'CANDIDATE_LOADING' });
    while (!(await loadAccess(${JSON.stringify(gate)}).then(() => true, () => false))) await loadWait(1);
    throw new Error('SENTINEL_CANDIDATE_LOAD_FAILURE');
    ${await readFile(worker, "utf8")}`);
  const loading = barrier();
  p.onLog(line => { if (line.includes("CANDIDATE_LOADING")) loading.release(); });
  const pushed = await request(p.config.folder, candidateId, true);
  await writeCurrent(p.config.folder, candidateId);
  await loading.ready;
  // An incompatible slot arrives and leaves while the replacement prepares.
  p.events.slotAppeared({ ...p.slot, slot: "invalid-key", coordinates: { row: 0, column: 1 }, pageIndex: undefined });
  p.events.slotDisappeared("invalid-key");
  await writeFile(gate, "release");
  await until(async () => {
    const response = await readJson<PushResponse>(join(p.config.folder, "response.json"));
    expect(response).toMatchObject({ id: candidateId, requestId: pushed.requestId, state: "refused" });
    expect(response?.reason).toContain("SENTINEL_CANDIDATE_LOAD_FAILURE");
  });
  // The transient slot revoked the accepted profile; the compatible cache
  // reconfirms it with no further push or slot event.
  await until(async () => { expect(await statusOf(p.config.folder)).toMatchObject({ id: p.oldId, state: "running" }); });
  expect(await readCurrent(p.config.folder)).toBe(p.oldId);
  p.events.keyDown(p.slot.slot);
  p.events.keyUp(p.slot.slot);
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain(">2<"); });
}, 30_000);

it.each([
  ["before the re-push is read", (folder: string) => join(folder, "e".repeat(64), "build.json")],
  ["while the re-push is read", (folder: string) => join(folder, "request.json")],
] as const)("answers a re-push after a crash with its own mount when the crash is reported %s", async (_when, heldPath) => {
  const p = await installed(crashableWorker);
  const started = (): number => p.logs.filter(line => line.includes("WORKER_STARTED")).length;
  // Hold an unrelated scan so the crash cannot be reported at once.
  let armed = true;
  const held = barrier();
  const release = barrier();
  cleanup.push(() => { release.release(); return Promise.resolve(); });
  fileGate.beforeRead = async path => {
    if (!armed || String(path) !== heldPath(p.config.folder)) return;
    armed = false;
    held.release();
    await release.ready;
  };
  const written: { readonly id: string; readonly state: string }[] = [];
  fileGate.beforeWrite = (path, data) => {
    if (String(path).startsWith(join(p.config.folder, "status.json.")) && typeof data === "string") written.push(JSON.parse(data) as { id: string; state: string });
    return Promise.resolve();
  };
  await request(p.config.folder, "e".repeat(64));
  await held.ready;
  await crashWhileBusy(p);
  // The documented recovery: push the same build again.
  const repush = await request(p.config.folder, p.oldId);
  release.release();
  await until(async () => {
    expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toMatchObject({ id: p.oldId, requestId: repush.requestId, state: "running" });
  });
  await settled(p.config.folder, "f".repeat(64));
  expect(started()).toBe(2);
  expect(p.logs.some(line => line.includes("SENTINEL_CRASH"))).toBe(true);
  // The crash belongs to the generation the re-push replaced; it never
  // republishes the deck as refused after that mount.
  expect(written.filter(status => status.id === p.oldId).at(-1)?.state).toBe("running");
  // The re-push mounted a fresh worker, which then reports itself.
  const latest = await request(p.config.folder, p.oldId);
  await until(async () => {
    expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toMatchObject({ id: p.oldId, requestId: latest.requestId, state: "running" });
  });
  expect(started()).toBe(2);
}, 60_000);

it("answers a re-push after a crash with the missing-slot refusal, then mounts it once slots appear, when the crash is reported with no installed slots", async () => {
  const p = await installed(crashableWorker);
  const started = (): number => p.logs.filter(line => line.includes("WORKER_STARTED")).length;
  await revokeAndHide(p);
  // Hold an unrelated scan so the crash cannot be reported at once.
  const absent = "e".repeat(64);
  let armed = true;
  const held = barrier();
  const release = barrier();
  cleanup.push(() => { release.release(); return Promise.resolve(); });
  fileGate.beforeRead = async path => {
    if (!armed || String(path) !== join(p.config.folder, absent, "build.json")) return;
    armed = false;
    held.release();
    await release.ready;
  };
  await request(p.config.folder, absent);
  await held.ready;
  await crashWhileBusy(p);
  // The documented recovery: push the same build again, before any slot shows.
  const repush = await request(p.config.folder, p.oldId);
  release.release();
  await until(async () => {
    const response = await readJson<PushResponse>(join(p.config.folder, "response.json"));
    expect(response).toMatchObject({ id: p.oldId, requestId: repush.requestId, state: "refused" });
    // The crash belongs to the generation this push replaces; the push is
    // refused only because no installed slot has appeared yet.
    expect(response?.reason).toMatch(/No installed slots/);
    expect(response?.reason).not.toContain("SENTINEL_CRASH");
  });
  expect(p.logs.some(line => line.includes("SENTINEL_CRASH"))).toBe(true);
  expect(started()).toBe(1);
  // That push lifted the crash's wait, so installed slots alone now mount it.
  p.events.slotAppeared(p.slot);
  await until(async () => { expect(await statusOf(p.config.folder)).toMatchObject({ id: p.oldId, state: "running" }); });
  expect(started()).toBe(2);
}, 60_000);
