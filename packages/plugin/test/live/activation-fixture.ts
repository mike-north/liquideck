/**
 * Each activation test file owns its filesystem gates, home and shell cleanup.
 * Import this fixture before the test file's filesystem and runtime bindings.
 */
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AppListeners, SlotAppearance, StreamDeckApp } from "@liquideck/stream-deck-app";
import { afterEach, expect, vi } from "vitest";
import { readCurrent, readStatus, writeJson, type PushRequest } from "../../src/live/live-folder.js";
import { startShell } from "../../src/live/shell.js";
import { packDeck } from "../../src/pack/pack-deck.js";
import { useTemporaryHome } from "../temporary-home.js";

// Workers, plugin processes and children started here never see the home folder of whoever runs the tests.
useTemporaryHome();

/** Delay only selected metadata reads or writes, never SDK behavior or hardware timing. */
const fileGate = vi.hoisted<{
  beforeWrite: (path: unknown, data: unknown) => Promise<void>;
  beforeRead: (path: unknown) => Promise<void>;
}>(() => ({ beforeWrite: () => Promise.resolve(), beforeRead: () => Promise.resolve() }));
export { fileGate };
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

/** Run instrumented copies in real worker threads without changing published build bytes. */
const workerPaths = vi.hoisted(() => new Map<string, string>());
vi.mock("node:worker_threads", async importOriginal => {
  const actual = await importOriginal<typeof import("node:worker_threads")>();
  return {
    ...actual,
    Worker: class extends actual.Worker {
      constructor(path: string | URL, options?: ConstructorParameters<typeof actual.Worker>[1]) {
        super(typeof path === "string" ? workerPaths.get(path) ?? path : path, options);
      }
    },
  };
});

/** A complete private copy keeps relative bundle imports available to the instrumented worker. */
export async function workerFixture(worker: string): Promise<string> {
  const mapped = workerPaths.get(worker);
  if (mapped !== undefined) return mapped;
  const build = dirname(worker);
  const directory = await mkdtemp(join(dirname(dirname(build)), ".worker-fixture-"));
  await cp(build, directory, { recursive: true });
  const entry = join(directory, "worker.js");
  workerPaths.set(worker, entry);
  workerPaths.set(entry, entry);
  return entry;
}

const fixture = fileURLToPath(new URL("../../../../fixtures/counter-only", import.meta.url));
const cli = fileURLToPath(new URL("../../dist/cli.js", import.meta.url));
/** Each case owns the handles it adds here. Teardown closes them before removing their project. */
export const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  fileGate.beforeWrite = () => Promise.resolve();
  fileGate.beforeRead = () => Promise.resolve();
  try { for (const stop of cleanup.splice(0).reverse()) await stop(); }
  finally { workerPaths.clear(); }
});

/** Await an externally observable outcome, without assuming worker or filesystem timing. */
export async function until(assertion: () => void | Promise<void>, timeout = 15_000): Promise<void> {
  await expect.poll(async () => { await assertion(); return true; }, { timeout }).toBe(true);
}

/** Explicit completion or failure makes lifecycle and SDK ordering independent of machine load. */
export function barrier() {
  let release = (): void => { throw new Error("Barrier not initialized"); };
  let fail: (cause: Error) => void = () => { throw new Error("Barrier not initialized"); };
  const ready = new Promise<void>((resolve, reject) => { release = resolve; fail = reject; });
  return { ready, release, fail };
}

/** Run the consumed CLI with a sentinel home and no inherited credentials. */
export function command(root: string, args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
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
export async function installed(beforeShell?: (path: string, root: string) => Promise<void>, prepare?: (root: string) => Promise<void>, packFixture?: (deckModule: string, outDir: string) => Promise<unknown>, mountFirst = true, now?: () => number) {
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
  if (beforeShell !== undefined) await beforeShell(await workerFixture(join(config.folder, oldId, "worker.js")), root);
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
export function svg(image: string | undefined): string {
  return Buffer.from(image?.split(",")[1] ?? "", "base64").toString("utf8");
}

/** Hold one worker lifecycle notification while the real worker runs its ordinary code. */
export async function holdWorker(worker: string, phase: "mounted" | "replayed" | "released" | "stopped", gate: string): Promise<void> {
  const path = await workerFixture(worker);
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


/** Prepare through the consumed CLI, retaining the same build identity that push will use. */
export async function preparedWorker(p: Awaited<ReturnType<typeof installed>>): Promise<string> {
  const out = join(p.root, "observed-candidate");
  expect((await command(p.root, ["pack", p.module, "--out", out])).code).toBe(0);
  const id = await readCurrent(join(out, "live"));
  if (id === undefined) throw new Error("Pack must select its build.");
  const directory = join(p.config.folder, id);
  await cp(join(out, "live", id), directory, { recursive: true });
  return workerFixture(join(directory, "worker.js"));
}

/** Observe real surface output after it has crossed the port; the observer never produces commands. */
export async function observeCommands(worker: string): Promise<void> {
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

/**
 * Publish one producer request record directly, so a response-path condition
 * cannot also break the producer's own polling. The shell sees the same
 * request record used to exercise the shell independently of selection.
 */
export async function request(folder: string, id: string, select = false): Promise<PushRequest> {
  const record: PushRequest = { id, requestId: randomUUID(), select, at: new Date().toISOString() };
  await writeJson(join(folder, "request.json"), record);
  return record;
}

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
export async function crashableWorker(entry: string, root: string): Promise<void> {
  const worker = await workerFixture(entry);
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

/** Wrap the real worker so each start logs WORKER_STARTED and its "replayed" barrier is withheld while `<root>/replay-trigger` reads "drop". */
export async function replayDroppingWorker(worker: string, root: string): Promise<void> {
  const trigger = join(root, "replay-trigger");
  await writeFile(trigger, "pass");
  const entry = await workerFixture(worker);
  const code = await readFile(entry, "utf8");
  await writeFile(entry, `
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

/** The selected deck's status, for waits on a specific outcome. */
export async function statusOf(folder: string) { return readStatus(folder); }

/** Pack a changed label as a second build in the installed live folder, without selecting it. */
export async function candidateBuild(p: Awaited<ReturnType<typeof installed>>, label: string): Promise<string> {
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
export async function crash(p: Awaited<ReturnType<typeof installed>>): Promise<void> {
  await writeFile(join(p.root, "crash-trigger"), "crash");
  await until(async () => { expect((await statusOf(p.config.folder))?.reason).toContain("SENTINEL_CRASH"); });
  await writeFile(join(p.root, "crash-trigger"), "calm");
}

/** Refuse an incompatible appearance, then remove every installed slot, leaving the profile unconfirmed. */
export async function revokeAndHide(p: Awaited<ReturnType<typeof installed>>): Promise<void> {
  p.events.slotAppeared({ ...p.slot, slot: "invalid-key", coordinates: { row: 0, column: 1 }, pageIndex: undefined });
  await until(async () => { expect(await statusOf(p.config.folder)).toMatchObject({ id: p.oldId, state: "refused" }); });
  p.events.slotDisappeared("invalid-key");
  p.events.slotDisappeared(p.slot.slot);
}

/** Publish a request for an absent build and wait for its refusal, which follows every scan queued before it. */
export async function settled(folder: string, id: string): Promise<void> {
  await request(folder, id);
  await until(async () => { expect(await statusOf(folder)).toMatchObject({ id, state: "refused" }); });
}

/**
 * Fail the attached deck while the serialized scan queue is busy, so its
 * failure cannot be reported yet. The worker's failure report and the
 * WORKER_FAILED line that follows it share one ordered port, so seeing that
 * line proves the shell already handled the failure before the held scan
 * continues.
 */
export async function crashWhileBusy(p: Awaited<ReturnType<typeof installed>>): Promise<void> {
  await writeFile(join(p.root, "crash-trigger"), "report-failure");
  await until(() => { expect(p.logs).toContain("[info] WORKER_FAILED"); });
  await writeFile(join(p.root, "crash-trigger"), "calm");
}
