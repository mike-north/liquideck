/** Activation must validate the slot cache at its asynchronous handoff boundaries, before acknowledging a replacement. */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { BEAT_MS, IMAGES_PER_SECOND } from "@liquideck/core";
import type { AppListeners, SlotAppearance, StreamDeckApp } from "@liquideck/stream-deck-app";
import { afterEach, expect, it, vi } from "vitest";

import { PROTOCOL, readCurrent, readJson, readStatus, writeCurrent, writeJson, type PushRequest, type PushResponse } from "../../src/live/live-folder.js";
import { pushDeck } from "../../src/live/push.js";
import { startShell } from "../../src/live/shell.js";
import { packDeck } from "../../src/pack/pack-deck.js";
import { ownDeadlines } from "./owned-deadlines.js";
import { useTemporaryHome } from "../temporary-home.js";

// Workers, plugin processes and children started here never see the home folder of whoever runs the tests.
useTemporaryHome();

/** Delay only selected metadata reads or writes, never SDK behavior or hardware timing. */
const fileGate = vi.hoisted<{
  beforeWrite: (path: unknown, data: unknown) => Promise<void>;
  beforeRead: (path: unknown) => Promise<void>;
}>(() => ({ beforeWrite: () => Promise.resolve(), beforeRead: () => Promise.resolve() }));
vi.mock("node:fs/promises", async importOriginal => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    async readFile(...args: Parameters<typeof actual.readFile>) {
      await fileGate.beforeRead(args[0]);
      return actual.readFile(...args);
    },
    async writeFile(...args: Parameters<typeof actual.writeFile>) {
      await fileGate.beforeWrite(args[0], args[1]);
      return actual.writeFile(...args);
    },
  };
});

const fixture = fileURLToPath(new URL("../../../../fixtures/counter-only", import.meta.url));
const cli = fileURLToPath(new URL("../../dist/cli.js", import.meta.url));
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  fileGate.beforeWrite = () => Promise.resolve();
  fileGate.beforeRead = () => Promise.resolve();
  for (const stop of cleanup.splice(0).reverse()) await stop();
});

/** Await an externally observable outcome, without assuming worker or filesystem timing. */
async function until(assertion: () => void | Promise<void>, timeout = 15_000): Promise<void> {
  await expect.poll(async () => { await assertion(); return true; }, { timeout }).toBe(true);
}

/** Explicit completion or failure makes lifecycle and SDK ordering independent of machine load. */
function barrier() {
  let release = (): void => { throw new Error("Barrier not initialized"); };
  let fail: (cause: Error) => void = () => { throw new Error("Barrier not initialized"); };
  const ready = new Promise<void>((resolve, reject) => { release = resolve; fail = reject; });
  return { ready, release, fail };
}

/** Run the consumed CLI with a sentinel home and no inherited credentials. */
function command(root: string, args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...args], { cwd: root, env: { HOME: join(root, "home"), PATH: "/usr/bin:/bin:/usr/sbin:/sbin" }, timeout: 20_000 });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (data: Buffer) => { stdout += data.toString(); });
    child.stderr.on("data", (data: Buffer) => { stderr += data.toString(); });
    child.once("error", reject);
    child.once("close", code => { resolve({ code, stdout, stderr }); });
  });
}

/** The recording seam has no SDK, hardware, app installation or source access. */
async function installed(beforeShell?: (path: string, root: string) => Promise<void>, prepare?: (root: string) => Promise<void>, packFixture?: (deckModule: string, outDir: string) => Promise<unknown>, mountFirst = true, now?: () => number) {
  // Retain generated project sources inside the worktree's ignored test area.
  const temporary = fileURLToPath(new URL("../../../../temp/", import.meta.url));
  await mkdir(temporary, { recursive: true });
  const root = await mkdtemp(join(temporary, "activation-"));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "home"));
  await cp(join(fixture, "src"), join(root, "src"), { recursive: true });
  await symlink(join(fixture, "node_modules"), join(root, "node_modules"), "dir");
  await writeFile(join(root, "package.json"), JSON.stringify({ name: "Sentinel", type: "module" }));
  await prepare?.(root);
  const module = join(root, "src/deck.ts");
  const out = join(root, "out");
  // Pack and push must share their worker entry path for content identity.
  // Existing subprocess cases keep the consumed CLI; an in-process producer
  // uses the corresponding real source pack, with no shell or worker double.
  if (packFixture === undefined) expect((await command(root, ["pack", module, "--out", out])).code).toBe(0);
  else await packFixture(module, out);
  const config = JSON.parse(await readFile(join(out, "com.liquideck.plugin.sdPlugin/bin/live.json"), "utf8")) as { folder: string; profileKey: { deviceType: number; pageCount: number; name: string } };
  const oldId = await readCurrent(config.folder);
  if (oldId === undefined) throw new Error("Pack must select its first build.");
  await beforeShell?.(join(config.folder, oldId, "worker.js"), root);
  const images: { slot: string; image: string }[] = [];
  const alerts: string[] = [];
  const pageRequests: { deviceId: string; pageIndex: number }[] = [];
  const logs: string[] = [];
  let listeners: AppListeners | undefined;
  let onLog: (line: string) => void = () => undefined;
  let onAlert = (): Promise<void> => Promise.resolve();
  let onImage: (image: string) => Promise<void> = () => Promise.resolve();
  let onSlice: (slot: string, image: string) => Promise<void> = () => Promise.resolve();
  let onPage: (deviceId: string, pageIndex: number) => Promise<void> = () => { throw new Error("Activation must not navigate the device."); };
  const app: StreamDeckApp = {
    listen(next) { listeners = next; },
    setKeyImage(slot, image) { images.push({ slot, image }); return onImage(image); },
    setSliceImage(slot, image) { return onSlice(slot, image); },
    showDevicePage(deviceId, pageIndex) { pageRequests.push({ deviceId, pageIndex }); return onPage(deviceId, pageIndex); },
    alertSlot(slot) { alerts.push(slot); return onAlert(); },
  };
  const shell = await startShell(app, { ...config, ...(now === undefined ? {} : { now }), env: { HOME: join(root, "home") }, log(line) { logs.push(line); onLog(line); } });
  cleanup.push(() => shell.stop());
  const events = listeners;
  if (events === undefined) throw new Error("Shell must listen before mounting.");
  const slot: SlotAppearance = { slot: "owned-key", kind: "key", deviceId: "sentinel", coordinates: { row: 0, column: 0 }, pageIndex: 0 };
  // A shell started with no installed slot has mounted nothing yet.
  if (mountFirst) {
    events.slotAppeared(slot);
    await until(() => { expect(images).toHaveLength(1); });
    events.keyDown(slot.slot);
    events.keyUp(slot.slot);
    await until(() => { expect(svg(images.at(-1)?.image)).toContain(">1<"); });
  }
  return {
    root, module, out, config, oldId, images, alerts, pageRequests, logs, events, slot, shell,
    onLog(callback: (line: string) => void) { onLog = callback; },
    onAlert(callback: () => Promise<void>) { onAlert = callback; },
    onImage(callback: (image: string) => Promise<void>) { onImage = callback; },
    onSliceImage(callback: (slot: string, image: string) => Promise<void>) { onSlice = callback; },
    onPage(callback: (deviceId: string, pageIndex: number) => Promise<void>) { onPage = callback; },
  };
}

/** Inspect what the seam actually drew, without snapshots or screenshot expectations. */
function svg(image: string | undefined): string {
  return Buffer.from(image?.split(",")[1] ?? "", "base64").toString("utf8");
}

/** Hold one worker lifecycle notification while the real worker runs its ordinary code. */
async function holdWorker(path: string, phase: "mounted" | "replayed" | "released" | "stopped", gate: string): Promise<void> {
  const code = await readFile(path, "utf8");
  await writeFile(path, `
    import { parentPort as gatePort } from 'node:worker_threads';
    import { access as gateAccess } from 'node:fs/promises';
    import { setTimeout as gateWait } from 'node:timers/promises';
    const originalPost = gatePort.postMessage.bind(gatePort);
    gatePort.postMessage = message => {
      if (message.type === ${JSON.stringify(phase)}) {
        originalPost({type:'log',level:'info',line:'LIFECYCLE_HELD'});
        if (${JSON.stringify(phase)} === 'stopped') originalPost({type:'command',id:900001,method:'setKeyImage',args:['owned-key','retired-image']});
        void (async () => {
          while (!(await gateAccess(${JSON.stringify(gate)}).then(() => true, () => false))) await gateWait(1);
          originalPost(message);
        })();
      } else originalPost(message);
    };
    ${code}`);
}

it.each(["mounted", "replayed"] as const)("refuses an invalid appearance received while %s is pending, without a false CLI acknowledgement or replacing the old deck", async phase => {
  const p = await installed();
  const before = [...p.images];
  const counter = join(p.root, "src/keys/counter.tsx");
  await writeFile(counter, (await readFile(counter, "utf8")).replace("String(taps)", '"CANDIDATE"'));
  const candidateOut = join(p.root, "candidate");
  expect((await command(p.root, ["pack", p.module, "--out", candidateOut])).code).toBe(0);
  const candidateId = await readCurrent(join(candidateOut, "live"));
  if (candidateId === undefined) throw new Error("Pack must select its build.");
  const candidate = join(p.config.folder, candidateId);
  await cp(join(candidateOut, "live", candidateId), candidate, { recursive: true });
  const gate = join(p.root, "release");
  await holdWorker(join(candidate, "worker.js"), phase, gate);
  const held = barrier();
  p.onLog(line => { if (line.includes("LIFECYCLE_HELD")) held.release(); });
  const alerted = barrier();
  const releaseAlerts = barrier();
  cleanup.push(() => { releaseAlerts.release(); return Promise.resolve(); });
  p.onAlert(() => { alerted.release(); return releaseAlerts.ready; });
  const pushed = command(p.root, ["push", p.module, "--out", p.out, "--timeout", "10"]);
  await held.ready;
  p.events.slotAppeared({ ...p.slot, slot: "legacy-key", coordinates: { row: 0, column: 1 }, pageIndex: undefined });
  await writeFile(gate, "release");
  await alerted.ready;
  // The refusal must not be hidden behind an earlier fresh success record.
  expect((await readStatus(p.config.folder))?.id).not.toBe(candidateId);
  // A never-retired predecessor leaves pictures alone. After retirement,
  // restoration redraws its current picture even without candidate exposure.
  expect(p.images).toEqual(phase === "mounted" ? before : [...before, ...before.slice(-1)]);
  releaseAlerts.release();
  const result = await pushed;
  expect(result.code).toBe(1);
  expect(result.stderr).toMatch(/page index.*reinstall/);
  // The held worker differs from staging, so the shell's profile diagnostic
  // remains visible while push withholds its fresh-install instructions.
  expect(result.stderr).toContain(`Delete "${candidate}" and push again.`);
  expect(result.stderr).not.toMatch(/uninstall|^\s*open /im);
  expect(result.stdout).not.toContain("Running deck");
  expect(await readCurrent(p.config.folder)).toBe(p.oldId);
  expect((await readStatus(p.config.folder))?.state).toBe("refused");
  p.events.slotDisappeared("legacy-key");
  p.events.keyDown(p.slot.slot);
  p.events.keyUp(p.slot.slot);
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain(">2<"); });
}, 30_000);


it("refuses an invalid appearance during an outstanding image acknowledgement and restores the old deck before reporting refusal", async () => {
  const p = await installed();
  const oldImage = p.images.at(-1)?.image;
  const counter = join(p.root, "src/keys/counter.tsx");
  await writeFile(counter, (await readFile(counter, "utf8")).replace("String(taps)", '"CANDIDATE"'));
  const sending = barrier();
  const releaseImage = barrier();
  cleanup.push(() => { releaseImage.release(); return Promise.resolve(); });
  p.onImage(image => {
    if (!svg(image).includes("CANDIDATE")) return Promise.resolve();
    sending.release();
    return releaseImage.ready;
  });
  const pushed = command(p.root, ["push", p.module, "--out", p.out, "--timeout", "10"]);
  await sending.ready;
  p.events.slotAppeared({ ...p.slot, slot: "invalid-key", coordinates: { row: 0, column: 1 }, pageIndex: 9 });
  releaseImage.release();
  const result = await pushed;
  expect(result.code).toBe(1);
  expect(result.stderr).toMatch(/page index.*reinstall/);
  expect(result.stdout).not.toContain("Running deck");
  expect(await readCurrent(p.config.folder)).toBe(p.oldId);
  expect((await readStatus(p.config.folder))?.state).toBe("refused");
  expect(p.images.at(-1)?.image).toBe(oldImage);
  p.events.slotDisappeared("invalid-key");
  p.events.keyDown(p.slot.slot);
  p.events.keyUp(p.slot.slot);
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain(">2<"); });
}, 30_000);


it("commits before bounded retirement; a later invalid appearance cannot restore the old worker or block future pushes and shutdown", async () => {
  const p = await installed((worker, root) => holdWorker(worker, "stopped", join(root, "never-release-retirement")));
  const retiring = barrier();
  p.onLog(line => { if (line.includes("LIFECYCLE_HELD")) retiring.release(); });
  const releaseAlerts = barrier();
  const alerted = barrier();
  cleanup.push(() => { releaseAlerts.release(); return Promise.resolve(); });
  p.onAlert(() => { alerted.release(); return releaseAlerts.ready; });
  const counter = join(p.root, "src/keys/counter.tsx");
  const original = await readFile(counter, "utf8");
  await writeFile(counter, original.replace("String(taps)", '"COMMITTED"'));
  const pushed = command(p.root, ["push", p.module, "--out", p.out, "--timeout", "10"]);
  await retiring.ready;
  const committed = await readStatus(p.config.folder);
  expect(committed?.state).toBe("running");
  expect(committed?.id).not.toBe(p.oldId);
  expect(svg(p.images.at(-1)?.image)).toContain("COMMITTED");
  p.events.slotAppeared({ ...p.slot, slot: "later-fault", coordinates: { row: 0, column: 1 }, pageIndex: undefined });
  expect((await pushed).code).toBe(0);
  await alerted.ready;
  expect(await readCurrent(p.config.folder)).toBe(committed?.id);
  expect(p.images.some(output => output.image === "retired-image")).toBe(false);
  releaseAlerts.release();
  await until(async () => { expect((await readStatus(p.config.folder))?.state).toBe("refused"); });
  // Repairing the later slot fault permits another ordinary push. Its progress
  // also proves the withheld old stop acknowledgement was bounded and reclaimed.
  p.events.slotDisappeared("later-fault");
  await writeFile(counter, original.replace("String(taps)", '"NEXT"'));
  expect((await command(p.root, ["push", p.module, "--out", p.out, "--timeout", "10"])).code).toBe(0);
  expect(svg(p.images.at(-1)?.image)).toContain("NEXT");
  expect(p.images.some(output => output.image === "retired-image")).toBe(false);
  await p.shell.stop();
}, 30_000);


it("validates an invalid arrival while running-status publication is deferred, before any acknowledgement commits", async () => {
  const p = await installed();
  const oldImage = p.images.at(-1)?.image;
  const preparingStatus = barrier();
  const releaseStatus = barrier();
  cleanup.push(() => { releaseStatus.release(); return Promise.resolve(); });
  fileGate.beforeWrite = (path, data) => {
    if (!String(path).includes("status.json.") || typeof data !== "string") return Promise.resolve();
    const record = JSON.parse(data) as { state?: string; id?: string };
    if (record.state !== "running" || record.id === p.oldId) return Promise.resolve();
    preparingStatus.release();
    return releaseStatus.ready;
  };
  const counter = join(p.root, "src/keys/counter.tsx");
  await writeFile(counter, (await readFile(counter, "utf8")).replace("String(taps)", '"CANDIDATE"'));
  const pushed = command(p.root, ["push", p.module, "--out", p.out, "--timeout", "10"]);
  await preparingStatus.ready;
  p.events.slotAppeared({ ...p.slot, slot: "late-legacy", coordinates: { row: 0, column: 1 }, pageIndex: undefined });
  releaseStatus.release();
  const result = await pushed;
  expect(result.code).toBe(1);
  expect(result.stdout).not.toContain("Running deck");
  expect(result.stderr).toMatch(/page index.*reinstall/);
  expect(await readCurrent(p.config.folder)).toBe(p.oldId);
  expect((await readStatus(p.config.folder))?.state).toBe("refused");
  expect(p.images.at(-1)?.image).toBe(oldImage);
  p.events.slotDisappeared("late-legacy");
  p.events.keyDown(p.slot.slot);
  p.events.keyUp(p.slot.slot);
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain(">2<"); });
}, 30_000);

it("replays a valid appearance received during status preparation and waits for its image acknowledgement", async () => {
  const p = await installed();
  const preparingStatus = barrier();
  const releaseStatus = barrier();
  const drawingNewSlot = barrier();
  const releaseImage = barrier();
  cleanup.push(() => { releaseStatus.release(); releaseImage.release(); return Promise.resolve(); });
  fileGate.beforeWrite = (path, data) => {
    if (!String(path).includes("status.json.") || typeof data !== "string") return Promise.resolve();
    const record = JSON.parse(data) as { state?: string; id?: string };
    if (record.state !== "running" || record.id === p.oldId) return Promise.resolve();
    preparingStatus.release();
    return releaseStatus.ready;
  };
  const counter = join(p.root, "src/keys/counter.tsx");
  await writeFile(counter, (await readFile(counter, "utf8")).replace("String(taps)", '"CURRENT"'));
  const pushed = command(p.root, ["push", p.module, "--out", p.out, "--timeout", "10"]);
  await preparingStatus.ready;
  p.onImage(() => {
    if (p.images.at(-1)?.slot !== "late-valid") return Promise.resolve();
    drawingNewSlot.release();
    return releaseImage.ready;
  });
  p.events.slotAppeared({ ...p.slot, slot: "late-valid", coordinates: { row: 0, column: 1 } });
  releaseStatus.release();
  await drawingNewSlot.ready;
  expect((await readStatus(p.config.folder))?.id).toBe(p.oldId);
  releaseImage.release();
  expect((await pushed).code).toBe(0);
  expect((await readStatus(p.config.folder))?.state).toBe("running");
  expect(p.images.some(output => output.slot === "late-valid")).toBe(true);
  expect(svg(p.images.findLast(output => output.slot === p.slot.slot)?.image)).toContain("CURRENT");
}, 30_000);

it("does not freshly acknowledge an unchanged worker if an invalid slot arrives during status preparation", async () => {
  const p = await installed();
  const prior = await readStatus(p.config.folder);
  const preparingStatus = barrier();
  const releaseStatus = barrier();
  const alerted = barrier();
  const releaseAlerts = barrier();
  cleanup.push(() => { releaseStatus.release(); releaseAlerts.release(); return Promise.resolve(); });
  fileGate.beforeWrite = (path, data) => {
    if (!String(path).includes("status.json.") || typeof data !== "string") return Promise.resolve();
    if ((JSON.parse(data) as { state?: string }).state !== "running") return Promise.resolve();
    preparingStatus.release();
    return releaseStatus.ready;
  };
  p.onAlert(() => { alerted.release(); return releaseAlerts.ready; });
  const pushed = command(p.root, ["push", p.module, "--out", p.out, "--timeout", "10"]);
  await preparingStatus.ready;
  p.events.slotAppeared({ ...p.slot, slot: "late-invalid", coordinates: { row: 0, column: 1 }, pageIndex: undefined });
  releaseStatus.release();
  await alerted.ready;
  expect((await readStatus(p.config.folder))?.at).toBe(prior?.at);
  releaseAlerts.release();
  expect((await pushed).code).toBe(1);
  expect(await readCurrent(p.config.folder)).toBe(p.oldId);
  p.events.slotDisappeared("late-invalid");
  p.events.keyDown(p.slot.slot);
  p.events.keyUp(p.slot.slot);
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain(">2<"); });
}, 30_000);


/** Prepare through the consumed CLI, retaining the same build identity that push will use. */
async function preparedWorker(p: Awaited<ReturnType<typeof installed>>): Promise<string> {
  const out = join(p.root, "observed-candidate");
  expect((await command(p.root, ["pack", p.module, "--out", out])).code).toBe(0);
  const id = await readCurrent(join(out, "live"));
  if (id === undefined) throw new Error("Pack must select its build.");
  const directory = join(p.config.folder, id);
  await cp(join(out, "live", id), directory, { recursive: true });
  return join(directory, "worker.js");
}

/** The shell can exercise an instrumented worker, but push cannot certify its altered disk bytes.
 * Restore the fixture's pristine worker after the mount so later pushes can validate its hash directory.
 */
async function expectInstrumentedMount(p: Awaited<ReturnType<typeof installed>>, result: Awaited<ReturnType<typeof command>>): Promise<void> {
  const request = await readJson<PushRequest>(join(p.config.folder, "request.json"));
  if (request === undefined) throw new Error("The shell must acknowledge a published request.");
  expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toMatchObject({
    id: request.id, requestId: request.requestId, state: "running",
  });
  const build = join(p.config.folder, request.id);
  expect(result).toMatchObject({ code: 1, stdout: "" });
  expect(result.stderr).toContain('Delete "' + build + '" and push again.');
  await cp(join(p.root, "observed-candidate", "live", request.id, "worker.js"), join(build, "worker.js"));
}

/** Observe real surface output after it has crossed the port; the observer never produces commands. */
async function observeCommands(worker: string): Promise<void> {
  await writeFile(worker, `
    import { parentPort as observedPort } from 'node:worker_threads';
    const observedPost = observedPort.postMessage.bind(observedPort);
    observedPort.postMessage = message => {
      observedPost(message);
      if (message.type === 'command' && message.method === 'setKeyImage') observedPost({type:'log',level:'info',line:'FRAME_PRODUCED'});
      if (message.type === 'command' && message.method === 'setSliceImage') observedPost({type:'log',level:'info',line:'SLICE_PRODUCED'});
      if (message.type === 'command' && message.method === 'showDevicePage') observedPost({type:'log',level:'info',line:'NAVIGATION_STAGED'});
    };
    ${await readFile(worker, "utf8")}`);
}

it.each(["key", "slice", "newer", "disappeared", "replaced", "stopped"] as const)("owns rejected images released after activation (%s)", async scenario => {
  const slice = scenario === "slice";
  const start = Date.parse("2026-11-02T10:40:00Z");
  let now = start;
  // The worker has just one time-driven change, followed by a still image.
  const p = await installed(observeCommands, root => writeFile(join(root, "src/deck.ts"), `
    import { at, defineDeck, key, page, state, stripLayer, STREAM_DECK_PLUS_XL } from '@liquideck/core';
    const changed = state({ initial: false, on: { replace: () => true } });
    const picture = { type: 'animate', start: new Date(${String(start + BEAT_MS)}), duration: 0,
      translate: [[0, 0], [0, 20]], children: [{ type: 'text', x: 72, y: 72, children: ['buffered'] }] };
    const control = key({ read: view => view.state(changed), tap: changed.replace(),
      show: newer => newer ? { type: 'text', x: 72, y: 72, children: ['newer'] } : picture });
    export default defineDeck({ device: STREAM_DECK_PLUS_XL,
      ${slice ? "pages: [page('Home', [])], strip: stripLayer({ show: () => picture })," : "pages: [page('Home', [at(0, 0, control)])],"}
    });`), undefined, false, () => now);

  const slot: SlotAppearance = slice ? { ...p.slot, slot: "owned-slice", kind: "dial" } : p.slot;
  const first = barrier();
  const staged = barrier();
  cleanup.push(() => { first.release(); staged.release(); return Promise.resolve(); });
  const attempts: { picture: string; at: number }[] = [];
  let visible: string | undefined;
  /** Only a successful SDK result changes the picture observed by the test. */
  async function send(image: string): Promise<void> {
    const art = svg(image);
    const picture = art.includes(">newer<") ? "newer" : art.includes("translate(0 20)") ? "settled" : "initial";
    attempts.push({ picture, at: performance.now() });
    if (attempts.length === 1) await first.ready;
    if (attempts.length === 2) await staged.ready;
    if (scenario === "key" || slice) {
      if (attempts.length === 3 || attempts.length === 5) throw new Error("released SDK image rejected");
      if (attempts.length === 4) throw new Error("released SDK disconnected");
    }
    visible = picture;
  }
  if (slice) p.onSliceImage((_slot, image) => send(image));
  else p.onImage(send);
  p.events.slotAppeared(slot);
  await until(() => { expect(attempts.map(attempt => attempt.picture)).toEqual(["initial"]); });
  now += BEAT_MS;
  const produced = slice ? "SLICE_PRODUCED" : "FRAME_PRODUCED";
  await until(() => { expect(p.logs.filter(line => line.includes(produced))).toHaveLength(2); });
  expect(attempts).toHaveLength(1);

  first.release();
  await until(async () => { expect((await readStatus(p.config.folder))?.state).toBe("running"); });
  await until(() => { expect(attempts.map(attempt => attempt.picture)).toEqual(["initial", "settled"]); });
  expect(visible).toBe("initial");
  if (scenario === "replaced") {
    // A held SDK result can arrive after the active generation has changed.
    await writeFile(p.module, `
      import { at, defineDeck, key, page, STREAM_DECK_PLUS_XL } from '@liquideck/core';
      export default defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page('Home', [at(0, 0,
        key({ show: () => ({ type: 'text', x: 72, y: 72, children: ['newer'] }) }),
      )])] });`);
    const pushed = command(p.root, ["push", p.module, "--out", p.out]);
    cleanup.push(() => pushed);
    expect((await pushed).code).toBe(0);
    expect(visible).toBe("newer");
    expect((await readStatus(p.config.folder))?.id).not.toBe(p.oldId);
  }
  const rejectedAt = performance.now();
  staged.fail(new Error("released SDK image rejected"));
  await until(() => { expect(p.logs.some(line => line.includes("released SDK image rejected"))).toBe(true); });

  if (scenario === "key" || slice) {
    await expect.poll(() => visible, { timeout: 3_000 }).toBe("settled");
    expect(attempts.map(attempt => attempt.picture)).toEqual(["initial", "settled", "settled", "settled", "settled", "settled"]);
    expect((attempts[2]?.at ?? 0) - rejectedAt).toBeGreaterThanOrEqual(250);
    for (const [index, attempt] of attempts.slice(3).entries()) {
      expect(attempt.at - (attempts[index + 2]?.at ?? 0)).toBeGreaterThanOrEqual(250);
    }
    expect(p.logs.filter(line => line.includes("released SDK image rejected"))).toHaveLength(1);
    expect(p.logs.filter(line => line.includes("released SDK disconnected"))).toHaveLength(1);
    return;
  }
  if (scenario === "newer") {
    p.events.keyDown(slot.slot);
    p.events.keyUp(slot.slot);
    await until(() => { expect(visible).toBe("newer"); });
  } else if (scenario === "disappeared") p.events.slotDisappeared(slot.slot);
  else if (scenario === "stopped") await p.shell.stop();
  await sleep(350);
  expect(attempts.map(attempt => attempt.picture)).toEqual(scenario === "newer" || scenario === "replaced" ? ["initial", "settled", "newer"] : ["initial", "settled"]);
}, 30_000);

it("commits a continuing animation after its finite initial SDK replay, and later push and shutdown progress with later frames still unacknowledged", async () => {
  const p = await installed();
  const counter = join(p.root, "src/keys/counter.tsx");
  const code = (await readFile(counter, "utf8"))
    .replace("{ Words, key, state }", "{ Breathe, Words, key, state }")
    .replace('<Words text={String(taps)} />', '<Breathe period={500}><Words text="ANIMATING" /></Breathe>');
  await writeFile(counter, code);
  await observeCommands(await preparedWorker(p));
  let produced = 0;
  p.onLog(line => { if (line.includes("FRAME_PRODUCED")) produced += 1; });
  const acknowledgements: ReturnType<typeof barrier>[] = [];
  let releasing = false;
  cleanup.push(() => { releasing = true; for (const ack of acknowledgements) ack.release(); return Promise.resolve(); });
  p.onImage(image => {
    if (!svg(image).includes("ANIMATING") || releasing) return Promise.resolve();
    const ack = barrier();
    acknowledgements.push(ack);
    return ack.ready;
  });
  const pushed = command(p.root, ["push", p.module, "--out", p.out]);
  await until(() => { expect(acknowledgements).toHaveLength(1); });
  const firstFrame = produced;
  await until(() => { expect(produced).toBeGreaterThan(firstFrame); });
  // A fresh frame is already waiting while the initial SDK send is held.
  // Progress must depend on that finite replay, not on the producer stopping.
  expect((await readStatus(p.config.folder))?.id).toBe(p.oldId);
  acknowledgements[0]?.release();
  await expectInstrumentedMount(p, await pushed);
  await until(() => { expect(acknowledgements.length).toBeGreaterThan(1); });
  acknowledgements[1]?.fail(new Error("sentinel queued SDK refusal"));
  await until(() => { expect(p.logs.some(line => line.includes("sentinel queued SDK refusal"))).toBe(true); });
  expect((await readStatus(p.config.folder))?.state).toBe("running");
  const ongoing = produced;
  expect((await command(p.root, ["push", p.module, "--out", p.out])).code).toBe(0);
  await until(() => { expect(produced).toBeGreaterThan(ongoing); });
  // Neither later SDK acknowledgement nor manual suspension of the animation
  // is necessary to process another request or reclaim the running worker.
  await p.shell.stop();
  expect(p.pageRequests).toEqual([]);
}, 30_000);

it.each(["current", "status"] as const)("navigation survives a press during %s preparation, follows its physical index and keeps later input/reload aligned", async gap => {
  const p = await installed(undefined, root => writeFile(join(root, "src/deck.ts"), `
    import { STREAM_DECK_PLUS_XL, at, defineDeck, key, page, showPage } from '@liquideck/core';
    import { counter } from './keys/counter.js';
    const next = (target: string) => key({show:()=>({type:'text',x:30,y:40,children:['Navigate']}),tap:showPage(target)});
    export default defineDeck({device:STREAM_DECK_PLUS_XL,pages:[
      page('Home',[at(0,0,counter()),at(0,1,next('Away'))]),
      page('Away',[at(0,0,counter()),at(0,1,next('Home'))])
    ]});`));
  const navigation: SlotAppearance = { ...p.slot, slot: "navigation", coordinates: { row: 0, column: 1 } };
  p.events.slotAppeared(navigation);
  await until(() => { expect(p.images.some(output => output.slot === navigation.slot)).toBe(true); });
  const counter = join(p.root, "src/keys/counter.tsx");
  const code = await readFile(counter, "utf8");
  await writeFile(counter, code.replace("String(taps)", '"C" + String(taps)'));
  await observeCommands(await preparedWorker(p));
  const preparing = barrier();
  const releaseMetadata = barrier();
  const releasePage = barrier();
  cleanup.push(() => { releaseMetadata.release(); releasePage.release(); return Promise.resolve(); });
  let candidateDrew = false;
  let armed = true;
  p.onImage(image => { if (svg(image).includes(">C0<")) candidateDrew = true; return Promise.resolve(); });
  p.onPage(() => releasePage.ready);
  if (gap === "current") {
    fileGate.beforeRead = path => {
      if (!armed || !candidateDrew || String(path) !== join(p.config.folder, "current")) return Promise.resolve();
      armed = false;
      preparing.release();
      return releaseMetadata.ready;
    };
  } else {
    fileGate.beforeWrite = (path, data) => {
      if (!armed || !String(path).includes("status.json.") || typeof data !== "string") return Promise.resolve();
      const record = JSON.parse(data) as { state?: string; id?: string };
      if (record.state !== "running" || record.id === p.oldId) return Promise.resolve();
      armed = false;
      preparing.release();
      return releaseMetadata.ready;
    };
  }
  const pushed = command(p.root, ["push", p.module, "--out", p.out, "--timeout", "10"]);
  await preparing.ready;
  p.events.keyDown(navigation.slot);
  p.events.keyUp(navigation.slot);
  // The accepted deck owns this press until acknowledgement. Its page
  // request is live work, even though candidate pictures are being prepared.
  await until(() => { expect(p.pageRequests.map(request => request.pageIndex)).toEqual([1]); });
  // Force a real cache-version retry as well as the metadata gap. The
  // accepted surface already remembers its asked-for page; repainting it
  // cannot reconstruct this request.
  p.events.slotAppeared({ ...p.slot, slot: "late-home-key", coordinates: { row: 0, column: 2 } });
  releaseMetadata.release();
  p.events.slotDisappeared(p.slot.slot);
  p.events.slotDisappeared(navigation.slot);
  p.events.slotDisappeared("late-home-key");
  const away = { ...p.slot, slot: "away-counter", pageIndex: 1 };
  const back = { ...navigation, slot: "away-navigation", pageIndex: 1 };
  p.events.slotAppeared(away);
  p.events.slotAppeared(back);
  releasePage.release();
  await expectInstrumentedMount(p, await pushed);
  p.events.keyDown(away.slot);
  p.events.keyUp(away.slot);
  await until(() => { expect(svg(p.images.findLast(output => output.slot === away.slot)?.image)).toContain(">C1<"); });
  p.events.keyDown(back.slot);
  p.events.keyUp(back.slot);
  await until(() => { expect(p.pageRequests.map(request => request.pageIndex)).toEqual([1, 0]); });
  p.events.slotDisappeared(away.slot);
  p.events.slotDisappeared(back.slot);
  const home = { ...p.slot, slot: "home-counter" };
  p.events.slotAppeared(home);
  p.events.slotAppeared({ ...navigation, slot: "home-navigation" });
  await until(() => { expect(svg(p.images.findLast(output => output.slot === home.slot)?.image)).toContain(">C0<"); });
  await writeFile(counter, code.replace("String(taps)", '"D" + String(taps)'));
  expect((await command(p.root, ["push", p.module, "--out", p.out, "--timeout", "10"])).code).toBe(0);
  expect(p.pageRequests.map(request => request.pageIndex)).toEqual([1, 0]);
  p.events.keyDown(home.slot);
  p.events.keyUp(home.slot);
  await until(() => { expect(svg(p.images.findLast(output => output.slot === home.slot)?.image)).toContain(">D1<"); });
}, 30_000);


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
  await expectInstrumentedMount(p, await pushed);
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
  await expectInstrumentedMount(p, await pushed);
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
  expect(result.stderr, diagnostics).toBe(`${reason}\nIf the error names a missing generated file under live/, delete that build's folder so push can write it again.\nCheck the LiquiDeck plugin log, fix the cause, then push again.\n`);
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
  await expectInstrumentedMount(p, result);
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
    await expectInstrumentedMount(p, await pushed);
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
  expect(await readJson<PushResponse>(join(p.config.folder, "response.json"))).toMatchObject({ id: attemptedId, requestId: request?.requestId, at: refusals[0]?.at, state: "refused", installAdvice: "required" });
  if (kind === "changed") {
    // Only this fixture rewrites the staged candidate's published worker.
    expect(result.message).toContain(`Delete "${join(p.config.folder, attemptedId)}" and push again.`);
    expect(result.message).not.toMatch(/uninstall|^\s*open /im);
  } else {
    expect(result.message).toMatch(/Preferences.*Plugins.*uninstall LiquiDeck.*install fresh/);
    expect(result.message).toContain(`open '${join(p.out, "com.liquideck.plugin.streamDeckPlugin")}'`);
    expect((await readFile(join(p.out, "com.liquideck.plugin.streamDeckPlugin"))).byteLength).toBeGreaterThan(0);
  }
  expect(await readStatus(p.config.folder)).toEqual(mounting);
  if (kind === "changed") {
    // Retry from the same staged bytes after removing the test's instrumentation.
    await cp(join(p.root, "candidate", "live", attemptedId, "worker.js"), join(p.config.folder, attemptedId, "worker.js"));
  }
  // A new request for the same refused build has its own identity and may now
  // succeed. An earlier refusal must not poison it, including unchanged code.
  expect((await pushDeck({ deckModule: p.module, outDir: p.out, profileName: p.config.profileKey.name, timeoutMs: 10_000 })).code).toBe(0);
  const later = await readJson<PushRequest>(join(p.config.folder, "request.json"));
  expect(later?.id).toBe(request?.id);
  expect((later?.at ?? "") > (request?.at ?? "")).toBe(true);
  expect((await readStatus(p.config.folder))?.state).toBe("running");
}, 30_000);

/**
 * Publish one producer request record directly, so a response-path condition
 * cannot also break the producer's own polling. The shell sees the same
 * request record used to exercise the shell independently of selection.
 */
async function request(folder: string, id: string, select = false): Promise<PushRequest> {
  const record: PushRequest = { id, requestId: randomUUID(), select, at: new Date().toISOString() };
  await writeJson(join(folder, "request.json"), record);
  return record;
}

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

/**
 * Wrap the real worker so each start logs WORKER_STARTED, a start fails with
 * SENTINEL_LOAD_FAILURE while `<root>/crash-trigger` reads "fail-load", and a
 * running worker throws SENTINEL_CRASH while it reads "crash". While it reads
 * "report-failure", a running worker instead reports SENTINEL_CRASH as its
 * failure once, takes the trigger back to "calm" so that no worker started
 * afterwards fails too, and then logs WORKER_FAILED on the same port, so that line
 * reaches the shell only after the shell has handled the failure. All are
 * ordinary worker behaviour: log messages, a failure report and an uncaught error.
 */
async function crashableWorker(worker: string, root: string): Promise<void> {
  const trigger = join(root, "crash-trigger");
  await writeFile(trigger, "calm");
  const code = await readFile(worker, "utf8");
  await writeFile(worker, `
    import { parentPort as startPort } from 'node:worker_threads';
    import { readFileSync as crashRead, writeFileSync as crashWrite } from 'node:fs';
    startPort.postMessage({ type: 'log', level: 'info', line: 'WORKER_STARTED' });
    if (crashRead(${JSON.stringify(trigger)}, 'utf8') === 'fail-load') throw new Error('SENTINEL_LOAD_FAILURE');
    let failureReported = false;
    setInterval(() => {
      const mode = crashRead(${JSON.stringify(trigger)}, 'utf8');
      if (mode === 'crash') throw new Error('SENTINEL_CRASH');
      if (mode !== 'report-failure' || failureReported) return;
      failureReported = true;
      crashWrite(${JSON.stringify(trigger)}, 'calm');
      startPort.postMessage({ type: 'failed', reason: 'SENTINEL_CRASH' });
      startPort.postMessage({ type: 'log', level: 'info', line: 'WORKER_FAILED' });
    }, 10);
    ${code}`);
}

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

/** Wrap the real worker so each start logs WORKER_STARTED and its "replayed" barrier is withheld while `<root>/replay-trigger` reads "drop". */
async function replayDroppingWorker(worker: string, root: string): Promise<void> {
  const trigger = join(root, "replay-trigger");
  await writeFile(trigger, "pass");
  const code = await readFile(worker, "utf8");
  await writeFile(worker, `
    import { parentPort as replayPort } from 'node:worker_threads';
    import { readFileSync as replayRead } from 'node:fs';
    const replayPost = replayPort.postMessage.bind(replayPort);
    replayPost({ type: 'log', level: 'info', line: 'WORKER_STARTED' });
    replayPort.postMessage = message => {
      if (message.type === 'replayed' && replayRead(${JSON.stringify(trigger)}, 'utf8') === 'drop') return;
      replayPost(message);
    };
    ${code}`);
}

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

/** The selected deck's status, for waits on a specific outcome. */
async function statusOf(folder: string) { return readStatus(folder); }

/** Pack a changed label as a second build in the installed live folder, without selecting it. */
async function candidateBuild(p: Awaited<ReturnType<typeof installed>>, label: string): Promise<string> {
  const counter = join(p.root, "src/keys/counter.tsx");
  await writeFile(counter, (await readFile(counter, "utf8")).replace("String(taps)", JSON.stringify(label)));
  const candidateOut = join(p.root, `candidate-${label}`);
  await packDeck({ deckModule: p.module, outDir: candidateOut, profileName: p.config.profileKey.name });
  const candidateId = await readCurrent(join(candidateOut, "live"));
  if (candidateId === undefined) throw new Error("Pack must select its build.");
  await cp(join(candidateOut, "live", candidateId), join(p.config.folder, candidateId), { recursive: true });
  return candidateId;
}

/** Crash the attached deck and wait until its failure is the published status. */
async function crash(p: Awaited<ReturnType<typeof installed>>): Promise<void> {
  await writeFile(join(p.root, "crash-trigger"), "crash");
  await until(async () => { expect((await statusOf(p.config.folder))?.reason).toContain("SENTINEL_CRASH"); });
  await writeFile(join(p.root, "crash-trigger"), "calm");
}

/** Refuse an incompatible appearance, then remove every installed slot, leaving the profile unconfirmed. */
async function revokeAndHide(p: Awaited<ReturnType<typeof installed>>): Promise<void> {
  p.events.slotAppeared({ ...p.slot, slot: "invalid-key", coordinates: { row: 0, column: 1 }, pageIndex: undefined });
  await until(async () => { expect(await statusOf(p.config.folder)).toMatchObject({ id: p.oldId, state: "refused" }); });
  p.events.slotDisappeared("invalid-key");
  p.events.slotDisappeared(p.slot.slot);
}

/** Publish a request for an absent build and wait for its refusal, which follows every scan queued before it. */
async function settled(folder: string, id: string): Promise<void> {
  await request(folder, id);
  await until(async () => { expect(await statusOf(folder)).toMatchObject({ id, state: "refused" }); });
}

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

/**
 * Fail the attached deck while the serialized scan queue is busy, so its
 * failure cannot be reported yet. The worker's failure report and the
 * WORKER_FAILED line that follows it share one ordered port, so seeing that
 * line proves the shell already handled the failure before the held scan
 * continues.
 */
async function crashWhileBusy(p: Awaited<ReturnType<typeof installed>>): Promise<void> {
  await writeFile(join(p.root, "crash-trigger"), "report-failure");
  await until(() => { expect(p.logs).toContain("[info] WORKER_FAILED"); });
  await writeFile(join(p.root, "crash-trigger"), "calm");
}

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
  const worker = join(p.config.folder, candidateId, "worker.js");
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

it("answers an unchanged re-push with its own reacknowledgement when a profile fault is reported before that push is read", async () => {
  const p = await installed();
  // Hold the profile fault's report at its first slot alert, before its
  // refusal is timestamped and published.
  let armed = true;
  const alerting = barrier();
  const release = barrier();
  cleanup.push(() => { release.release(); return Promise.resolve(); });
  p.onAlert(async () => {
    if (!armed) return;
    armed = false;
    alerting.release();
    await release.ready;
  });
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
async function identified(worker: string, label: string): Promise<void> {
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
  const workerPath = join(p.config.folder, other, "worker.js");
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
