/**
 * Kept sources through the real plugin shell and the emulated Stream Deck
 * app, with a temporary home folder. Every expectation comes from
 * `docs/research/kept-sources.md`:
 *
 * - §3: one JSON file per kept source at
 *   `~/.local/state/liquideck-kept/<profile name>/<name>.json`, holding the data
 *   and only the data; what survives a restart, a replug, a push and a
 *   reinstall; a renamed profile starts fresh and leaves the old folder on
 *   disk; the push hand-over, in which accepted work and covering saves
 *   retain file access until drained or stopped, and what a fresh shell
 *   can load when restart interrupts that hand-over.
 * - §6: data outside the shape starts from `initial`, is logged, and is set
 *   aside as `<name>.set-aside.json` at the first write.
 *
 * @see ../../../../docs/research/kept-sources.md
 */
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { emulateStreamDeckApp, profileLayout, type EmulatedStreamDeckApp } from "@liquideck/stream-deck-app";
import { afterEach, expect, it, vi } from "vitest";

import { packDeck } from "../../src/pack/pack-deck.js";
import type { ProfileKey } from "../../src/live/live-folder.js";
import { pushDeck } from "../../src/live/push.js";
import { startShell } from "../../src/live/shell.js";
import { useTemporaryHome } from "../temporary-home.js";
import { freezeRetirement } from "./retirement-clock.js";

// Workers, plugin processes and children started here never see the home folder of whoever runs the tests.
useTemporaryHome();

const sample = fileURLToPath(new URL("../../../../examples/sample-deck", import.meta.url));
const PATH = "/usr/bin:/bin:/usr/sbin:/sbin";
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => { vi.restoreAllMocks(); vi.useRealTimers(); for (const stop of cleanup.splice(0).reverse()) await stop(); });

const ts = String.raw;

/** The protected hand-over fixture reverses by key press, before its automatic deadline. */
const EXPLICIT_UNDO_DEADLINE = "2099-01-01T00:00:00.000Z";

/** Poll for an observable outcome, bounded without assuming worker startup speed. */
async function until(assertion: () => void | Promise<void>): Promise<void> {
  await expect.poll(async () => { await assertion(); return true; }, { timeout: 15_000 }).toBe(true);
}

/** The kept source: one count, starting at zero. */
const SOURCE = ts`
import { defineKeptSource } from "@liquideck/core";

export const count = defineKeptSource({ name: "count", shape: { n: "integer" }, initial: { n: 0 } });
`;

/** What a deck build does beyond counting, for the hand-over cases. */
interface DeckOptions {
  /** Include a key that starts or reverses a synthetic effect through a protected slot. */
  readonly undo?: boolean;
  /**
   * While no file exists at this path, every rename of a kept-data file in
   * this build's worker waits, so a save stays under way at the push. The
   * worker's own file system calls are wrapped for this; the next build's
   * are not.
   */
  readonly holdSavesUntil?: string;
  /**
   * Once a file exists at `when`, this build's worker reports that it failed
   * and then blocks in a synchronous call for three seconds, which stopping
   * the worker cannot cut short. The shell of the blocking process's id is
   * written to `pid` first, so the test can tell when the block has ended.
   */
  readonly failAndBlock?: { readonly when: string; readonly pid: string };
  /**
   * When this build is loaded by the plugin's worker, whose home folder is
   * `home`, it writes `file` and does not finish loading until `until`
   * exists.
   */
  readonly onLoad?: { readonly home: string; readonly file: string; readonly until: string };
  /**
   * Every read of a file in `folder` by this build's worker appends
   * `read <file name>` to `trace`, and every write of a save's temporary file
   * there appends `write <file name>`, with the temporary suffix removed. So
   * the trace shows each load and each save this build makes, and nothing
   * another build does.
   */
  readonly traceKept?: { readonly folder: string; readonly trace: string };
}

/**
 * A deck of seven keys. The key at (0, 0) shows the count after a label and
 * adds one when tapped; it shows `loading` while the count loads, and
 * `unavailable` when it cannot be read. The key at (0, 1) starts a run that writes 100, then
 * waits for the file at `release` to exist and writes 200. The key at (0, 2)
 * blocks its worker until the file at `release` exists, so the worker
 * answers nothing meanwhile. The key at (0, 3) ends its worker, as a crash
 * does. The key at (0, 4) starts a run that works at once and leaves behind
 * a timer that writes 999 after it, unawaited. The key at (0, 5) starts a
 * run that writes 1.5, outside the shape, and does not await it. The key at
 * (0, 6) blocks its worker in a synchronous call for four seconds, which
 * stopping the worker cannot cut short.
 */
function deckSource(label: string, release: string, options: DeckOptions = {}): string {
  const protectedKey = options.undo === true ? ts`
const light = defineUndo({
  name: "light", shape: {},
  start: () => { console.info("LIGHT_STARTED"); },
  undo: () => undefined,
});
const undoKey = key({
  read: view => view.data(light.source),
  show: ({ value }) => ({ type: "text", x: 72, y: 72, children: [value === undefined ? "undo loading" : value.pending === undefined ? "undo ready" : "undo owed"] }),
  tap: ({ value }) => {
    return value?.pending === undefined ? light.start({}, new Date(${JSON.stringify(EXPLICIT_UNDO_DEADLINE)})) : light.undo(value.pending.id);
  },
});
` : "";
  const holdSaves = options.holdSavesUntil === undefined ? "" : ts`
import { syncBuiltinESMExports } from "node:module";
import fsPromises from "node:fs/promises";

const rename = fsPromises.rename;
fsPromises.rename = async (from, to) => {
  while (!existsSync(${JSON.stringify(options.holdSavesUntil)})) await new Promise((resolve) => setTimeout(resolve, 10));
  return rename(from, to);
};
syncBuiltinESMExports();
`;
  const failAndBlock = options.failAndBlock === undefined ? "" : ts`
import { parentPort } from "node:worker_threads";

if (parentPort !== null) {
  const watching = setInterval(() => {
    if (!existsSync(${JSON.stringify(options.failAndBlock.when)})) return;
    clearInterval(watching);
    parentPort.postMessage({ type: "failed", reason: "failed while handing over" });
    execSync(${JSON.stringify(`echo $$ > ${options.failAndBlock.pid}; exec /bin/sleep 3`)});
  }, 5);
}
`;
  const onLoad = options.onLoad === undefined ? "" : ts`
if (process.env["HOME"] === ${JSON.stringify(options.onLoad.home)}) {
  writeFileSync(${JSON.stringify(options.onLoad.file)}, "");
  while (!existsSync(${JSON.stringify(options.onLoad.until)})) await new Promise((resolve) => setTimeout(resolve, 5));
}
`;
  const traceKept = options.traceKept === undefined ? "" : ts`
import { appendFileSync } from "node:fs";
import { syncBuiltinESMExports as syncTraced } from "node:module";
import tracedFs from "node:fs/promises";

const tracedFolder = ${JSON.stringify(options.traceKept.folder + "/")};
const traced = (kind, path) => {
  const name = String(path);
  if (name.startsWith(tracedFolder)) appendFileSync(${JSON.stringify(options.traceKept.trace)}, kind + " " + name.slice(tracedFolder.length).replace(/\.[^.]+\.tmp$/, "") + "\n");
};
const tracedRead = tracedFs.readFile;
tracedFs.readFile = (path, ...rest) => { traced("read", path); return tracedRead(path, ...rest); };
const tracedWrite = tracedFs.writeFile;
tracedFs.writeFile = (path, ...rest) => { traced("write", path); return tracedWrite(path, ...rest); };
syncTraced();
`;
  return ts`
import { execSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { STREAM_DECK_PLUS_XL, action, at, defineActions, defineDeck, ${options.undo === true ? "defineUndo, " : ""}key, page } from "@liquideck/core";
${holdSaves}
${traceKept}
import { count } from "./sources/count.js";
${failAndBlock}
${onLoad}
const { bump, handOver, block, crash, leaveBehind, fireAndForget, blockNatively } = defineActions({
  bump: action((_: undefined) => undefined, { expect: () => count.patch(({ n }) => ({ n: n + 1 })) }),
  handOver: action(async (_: undefined, { write, signal }) => {
    await write(count, () => ({ n: 100 }));
    while (!existsSync(${JSON.stringify(release)}) && !signal.aborted) await new Promise((resolve) => setTimeout(resolve, 10));
    await write(count, () => ({ n: 200 }));
  }),
  block: action((_: undefined) => {
    while (!existsSync(${JSON.stringify(release)})) { /* the worker answers nothing until the file exists */ }
    return undefined;
  }),
  crash: action((_: undefined) => { process.exit(1); }),
  leaveBehind: action((_: undefined, { write }) => {
    setTimeout(() => { void write(count, () => ({ n: 999 })); }, 50);
    return undefined;
  }),
  fireAndForget: action((_: undefined, { write }) => {
    void write(count, () => ({ n: 1.5 }));
    return undefined;
  }),
  blockNatively: action((_: undefined) => {
    // Blocks this thread in a synchronous call until the release file exists (or the project is gone), however long the deck takes to let go.
    execSync(${JSON.stringify(`while [ ! -e '${release}' ] && [ -d '${dirname(release)}' ]; do /bin/sleep 0.05; done`)});
    return undefined;
  }),
});

const counter = key({
  read: (view) => view.data(count),
  show: ({ value, stale }) => ({ type: "text", x: 72, y: 72, children: [${JSON.stringify(label)} + " " + (value === undefined ? (stale ? "unavailable" : "loading") : String(value.n))] }),
  tap: bump(),
});

const handing = key({ show: () => ({ type: "text", x: 72, y: 72, children: ["hand over"] }), tap: handOver() });
const blocking = key({ show: () => ({ type: "text", x: 72, y: 72, children: ["block"] }), tap: block() });
const crashing = key({ show: () => ({ type: "text", x: 72, y: 72, children: ["crash"] }), tap: crash() });
const leaving = key({ show: () => ({ type: "text", x: 72, y: 72, children: ["leave behind"] }), tap: leaveBehind() });
const forgetting = key({ show: () => ({ type: "text", x: 72, y: 72, children: ["fire and forget"] }), tap: fireAndForget() });
const nativelyBlocking = key({ show: () => ({ type: "text", x: 72, y: 72, children: ["block natively"] }), tap: blockNatively() });
${protectedKey}

export default defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("Home", [at(0, 0, counter), at(0, 1, handing), at(0, 2, blocking), at(0, 3, crashing), at(0, 4, leaving), at(0, 5, forgetting), at(0, 6, nativelyBlocking)${options.undo === true ? ", at(0, 7, undoKey)" : ""}])]${options.undo === true ? ", undos: [light]" : ""} });
`;
}

/** A disposable project for the deck above, with the sample's installed dependencies and its own home folder. */
async function keptProject() {
  const root = await mkdtemp(join(tmpdir(), "kept-project-"));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  await symlink(join(sample, "node_modules"), join(root, "node_modules"), "dir");
  await writeFile(join(root, "package.json"), JSON.stringify({ name: "kept-deck", type: "module" }));
  await mkdir(join(root, "src/sources"), { recursive: true });
  await writeFile(join(root, "src/sources/count.ts"), SOURCE);
  const deckModule = join(root, "src/deck.ts");
  const release = join(root, "release");
  await writeFile(deckModule, deckSource("count", release));
  const home = join(root, "home");
  await mkdir(home);
  const outDir = join(root, "dist");
  return { root, deckModule, release, home, outDir, state: join(home, ".local/state/liquideck-kept") };
}

type Project = Awaited<ReturnType<typeof keptProject>>;

/** Pack the project as `profileName`, then start a shell on an emulated app that installs it: a fresh plugin process. */
async function install(p: Project, profileName = "kept-deck", env: NodeJS.ProcessEnv = { HOME: p.home, PATH }, now?: () => number) {
  const packed = await packDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName });
  return start(p, packed.stageDir, packed.deck, env, true, now);
}

/** Start a shell from a packed stage, as the app starting the plugin does, with the deck worker's environment `env`; resolves once the deck has mounted unless `mounts` is false. */
async function start(p: Project, stageDir: string, deck: Parameters<typeof profileLayout>[0], env: NodeJS.ProcessEnv = { HOME: p.home, PATH }, mounts = true, now?: () => number) {
  const options = JSON.parse(await readFile(join(stageDir, "bin/live.json"), "utf8")) as { folder: string; profileKey: ProfileKey };
  const app = emulateStreamDeckApp({ profile: profileLayout(deck), collapseInstallWait: true });
  const logs: string[] = [];
  const shell = await startShell(app, { ...options, env, ...(now === undefined ? {} : { now }), log: (line) => { logs.push(line); } });
  cleanup.push(() => shell.stop());
  app.install();
  if (mounts) await until(() => { expect(image(app, 1)).toContain(">hand over<"); });
  return { app, shell, logs, stageDir, deck };
}

/** Decode the SVG the seam sends for a key, so assertions name the label a user sees. */
function image(app: EmulatedStreamDeckApp, column: number): string {
  return Buffer.from((app.imageAt(app.slotAt({ kind: "key", row: 0, column })) ?? "").split(",")[1] ?? "", "base64").toString("utf8");
}

/** Wait until the counter key shows `text`. */
async function shows(app: EmulatedStreamDeckApp, text: string): Promise<void> {
  await until(() => { expect(image(app, 0)).toContain(`>${text}<`); });
}

it("reloads separate values for profile names whose old folder names collide", async () => {
  const p = await keptProject();
  const other = await keptProject();
  const q = { ...other, home: p.home, state: p.state };
  const first = await install(p, "@team/a-b");
  await shows(first.app, "count 0");
  first.app.tap({ row: 0, column: 0 });
  await shows(first.app, "count 1");
  await first.shell.stop();
  const second = await install(q, "@team-a/b");
  await shows(second.app, "count 0");
  second.app.tap({ row: 0, column: 0 });
  second.app.tap({ row: 0, column: 0 });
  await shows(second.app, "count 2");
  await second.shell.stop();
  const reloadedFirst = await start(p, first.stageDir, first.deck);
  const reloadedSecond = await start(q, second.stageDir, second.deck);
  await shows(reloadedFirst.app, "count 1");
  await shows(reloadedSecond.app, "count 2");
}, 30_000);

it("logs one kept-data read warning naming both folders without loading or moving old data", async () => {
  const p = await keptProject();
  const legacy = join(p.home, ".local/state/liquideck", "-team-a-b");
  await mkdir(legacy, { recursive: true });
  await writeFile(join(legacy, "count.json"), '{"n":42}');
  const running = await install(p, "@team/a-b");
  await shows(running.app, "count unavailable");
  running.app.tap({ row: 0, column: 0 });
  running.app.tap({ row: 0, column: 0 });
  await until(() => { expect(running.logs.some(line => line.includes("was not performed"))).toBe(true); });
  const warnings = running.logs.filter(line => line.includes("count: could not be read:"));
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toContain(legacy);
  expect(warnings[0]).toContain(join(p.state, "~_0040team_002fa-b"));
  expect(await readFile(join(legacy, "count.json"), "utf8")).toBe('{"n":42}');
}, 30_000);

it("refuses ordinary and protected actions until a stopped profile's folder has been moved", async () => {
  const p = await keptProject();
  const legacy = join(p.home, ".local/state/liquideck", "kept-deck");
  const target = join(p.state, "kept-deck");
  await mkdir(legacy, { recursive: true });
  await writeFile(join(legacy, "count.json"), '{"n":42}');
  await writeFile(join(legacy, "light.undo.json"), '{}');
  await writeFile(p.deckModule, deckSource("count", p.release, { undo: true }));
  const first = await install(p);
  await shows(first.app, "count unavailable");
  first.app.tap({ row: 0, column: 0 });
  await until(() => { expect(image(first.app, 7)).toContain(">undo loading<"); });
  first.app.tap({ row: 0, column: 7 });
  await until(() => {
    expect(first.logs.some(line => line.includes("bump was not performed"))).toBe(true);
    expect(first.logs).toContainEqual(expect.stringContaining("light.start failed: light could not be read"));
  });
  const warning = first.logs.find(line => line.includes("count: could not be read"));
  for (const detail of [legacy, target, "Stop the old plugin", "real devices", "restart"]) {
    expect(warning).toContain(detail);
  }
  expect(first.logs).not.toContain("[info] LIGHT_STARTED");
  expect(await readFile(join(legacy, "count.json"), "utf8")).toBe('{"n":42}');
  expect(await readFile(join(legacy, "light.undo.json"), "utf8")).toBe('{}');
  expect(existsSync(target)).toBe(false);

  await first.shell.stop();
  await mkdir(p.state, { recursive: true });
  await rename(legacy, target);
  const restarted = await start(p, first.stageDir, first.deck);
  await shows(restarted.app, "count 42");
  await until(() => { expect(image(restarted.app, 7)).toContain(">undo ready<"); });
  restarted.app.tap({ row: 0, column: 0 });
  await until(async () => { expect(await readFile(join(target, "count.json"), "utf8")).toBe('{"n":43}'); });
  expect(existsSync(legacy)).toBe(false);
}, 30_000);

it.each(["mkdir", "move"] as const)("ends a single old-folder warning after a manual %s and retries the running source", async recovery => {
  const p = await keptProject();
  const legacy = join(p.home, ".local/state/liquideck", "-me-deck");
  const target = join(p.state, "~_0040me_002fdeck");
  await mkdir(legacy, { recursive: true });
  await writeFile(join(legacy, "count.json"), '{"n":42}');
  const running = await install(p, "@me/deck");
  await shows(running.app, "count unavailable");
  running.app.tap({ row: 0, column: 0 });
  await until(() => { expect(running.logs.some(line => line.includes("was not performed"))).toBe(true); });
  const warnings = (): string[] => running.logs.filter(line => line.includes("count: could not be read:"));
  expect(warnings()).toHaveLength(1);
  expect(warnings()[0]).toContain(legacy);
  expect(warnings()[0]).toContain(target);

  await mkdir(p.state, { recursive: true });
  if (recovery === "mkdir") await mkdir(target);
  else await rename(legacy, target);
  running.app.tap({ row: 0, column: 0 });
  const expected = recovery === "mkdir" ? 1 : 43;
  await shows(running.app, `count ${String(expected)}`);
  await until(async () => { expect(await readFile(join(target, "count.json"), "utf8")).toBe(JSON.stringify({ n: expected })); });
  expect(warnings()).toHaveLength(1);
  if (recovery === "mkdir") expect(await readFile(join(legacy, "count.json"), "utf8")).toBe('{"n":42}');
  else expect(existsSync(legacy)).toBe(false);
}, 30_000);

it("leaves an over-long profile's kept data unavailable instead of loading initial or shortening the folder", async () => {
  const p = await keptProject();
  const running = await install(p, "/".repeat(60));
  await shows(running.app, "count unavailable");
  expect(running.logs.some(line => line.includes("count: could not be read:") && line.includes("255 bytes"))).toBe(true);
  expect(running.logs.filter(line => /deck worker exited|did not confirm/i.test(line))).toEqual([]);
  expect(existsSync(p.state)).toBe(false);
}, 30_000);

/** Push the project's deck module as it now stands. */
async function push(p: Project) {
  return pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "kept-deck", timeoutMs: 10_000 });
}

/** Read a file's text, or `undefined` when there is none. */
async function text(path: string): Promise<string | undefined> {
  return existsSync(path) ? readFile(path, "utf8") : undefined;
}

/**
 * Leave one real worker alive while its native join remains unconfirmed.
 * Other workers terminate normally. Cleanup joins the actual thread once
 * the caller has opened any file gate, and all callers share that result.
 */
function delayTermination(worker: Worker) {
  const joined = Promise.withResolvers<number>();
  const started = Promise.withResolvers<undefined>();
  // eslint-disable-next-line @typescript-eslint/unbound-method -- The saved native method is called with its actual worker receiver.
  const terminate = Worker.prototype.terminate;
  vi.spyOn(Worker.prototype, "terminate").mockImplementation(function(this: Worker) {
    if (this !== worker) return terminate.call(this);
    started.resolve(undefined);
    return joined.promise;
  });
  let finished: Promise<void> | undefined;
  return {
    started: started.promise,
    finish(): Promise<void> {
      finished ??= terminate.call(worker).then(code => { joined.resolve(code); });
      return finished;
    },
  };
}

it("keeps the data, and only the data, as JSON in ~/.local/state/liquideck-kept/<profile name>/<name>.json, written at the press", async () => {
  const p = await keptProject();
  const running = await install(p);
  await shows(running.app, "count 0");
  expect(await text(join(p.state, "kept-deck/count.json"))).toBeUndefined();
  running.app.tap({ row: 0, column: 0 });
  running.app.tap({ row: 0, column: 0 });
  await shows(running.app, "count 2");
  await until(async () => { expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":2}'); });
}, 30_000);

it("survives a plugin restart: the new process loads what was kept", async () => {
  const p = await keptProject();
  const first = await install(p);
  first.app.tap({ row: 0, column: 0 });
  first.app.tap({ row: 0, column: 0 });
  await until(async () => { expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":2}'); });
  await first.shell.stop();
  const second = await start(p, first.stageDir, first.deck);
  await shows(second.app, "count 2");
}, 30_000);

it("currently replays an end when an old owed record is restored before restart or reinstall (due-work §10 question 9)", async () => {
  const p = await keptProject();
  const calls = join(p.root, "ends");
  const file = join(p.state, "kept-deck/focus.json");
  const owed = '{"at":"2000-01-01T00:00:00.000Z","done":false}';
  // The file records actual body executions independently of the kept acknowledgement.
  await writeFile(p.deckModule, ts`
import { appendFileSync } from "node:fs";
import { STREAM_DECK_PLUS_XL, action, at, defineActions, defineDeck, defineKeptSource, key, page } from "@liquideck/core";
const focus = defineKeptSource({ name: "focus", shape: { at: "date", done: "boolean" }, initial: { at: new Date("2000-01-01T00:00:00.000Z"), done: false },
  due: data => data.done ? undefined : { at: data.at, perform: () => end() } });
const { end } = defineActions({ end: action(async (_, { write }) => {
  appendFileSync(${JSON.stringify(calls)}, "end\n");
  await write(focus, data => ({ ...data, done: true }));
}) });
export default defineDeck({ device: STREAM_DECK_PLUS_XL, dueSources: [focus], pages: [page("Home", [
  at(0, 0, key({ read: view => view.data(focus), show: ({ value }) => ({ type: "text", x: 72, y: 72, children: [String(value?.done)] }) })),
  at(0, 1, key({ show: () => ({ type: "text", x: 72, y: 72, children: ["hand over"] }) })),
])] });
`);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, owed);
  const now = () => Date.parse("2026-01-01T12:00:00.000Z");
  const first = await install(p, "kept-deck", { HOME: p.home, PATH }, now);
  await until(async () => { expect(await text(calls)).toBe("end\n"); expect(JSON.parse((await text(file)) ?? "null")).toEqual({ at: "2000-01-01T00:00:00.000Z", done: true }); });
  await first.shell.stop();
  // Model the disk outcome of an old rename; survival of a physical writer is a separate observation.
  await writeFile(file, owed);
  const restarted = await start(p, first.stageDir, first.deck, { HOME: p.home, PATH }, true, now);
  await until(async () => { expect(await text(calls)).toBe("end\nend\n"); });
  expect(restarted.logs).toContain("[warn] focus: what was due at 2000-01-01T00:00:00.000Z: end began late, at 2026-01-01T12:00:00.000Z");
  await until(async () => { expect(JSON.parse((await text(file)) ?? "null")).toEqual({ at: "2000-01-01T00:00:00.000Z", done: true }); });
  await restarted.shell.stop();
  const consumed = await start(p, first.stageDir, first.deck, { HOME: p.home, PATH }, true, now);
  await until(() => { expect(image(consumed.app, 0)).toContain(">true<"); });
  expect(await text(calls)).toBe("end\nend\n");
  expect(consumed.logs.some(line => line.includes("end began late"))).toBe(false);
  await consumed.shell.stop();
  await writeFile(file, owed);
  const reinstalled = await install(p, "kept-deck", { HOME: p.home, PATH }, now);
  await until(async () => { expect(await text(calls)).toBe("end\nend\nend\n"); });
  expect(reinstalled.logs).toContain("[warn] focus: what was due at 2000-01-01T00:00:00.000Z: end began late, at 2026-01-01T12:00:00.000Z");
}, 30_000);

it("holds kept data in memory across a replug, without reading the file again", async () => {
  const p = await keptProject();
  const running = await install(p);
  running.app.tap({ row: 0, column: 0 });
  await until(async () => { expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":1}'); });
  // Another tool writes the file. The deck reads it only when it mounts, so a
  // replug ignores it, and the deck's next save overwrites it.
  await writeFile(join(p.state, "kept-deck/count.json"), '{"n":50}');
  running.app.replug();
  await shows(running.app, "count 1");
  running.app.tap({ row: 0, column: 0 });
  await shows(running.app, "count 2");
  await until(async () => { expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":2}'); });
}, 30_000);

it("survives a push: the new build shows what the old one kept", async () => {
  const p = await keptProject();
  const running = await install(p);
  for (let tap = 0; tap < 3; tap += 1) running.app.tap({ row: 0, column: 0 });
  await shows(running.app, "count 3");
  await writeFile(p.deckModule, deckSource("pushed", p.release));
  expect((await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "kept-deck", timeoutMs: 10_000 })).code).toBe(0);
  await shows(running.app, "pushed 3");
  running.app.tap({ row: 0, column: 0 });
  await shows(running.app, "pushed 4");
  await until(async () => { expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":4}'); });
}, 30_000);

it("survives a reinstall, even after dist/ is removed and packed again", async () => {
  const p = await keptProject();
  const first = await install(p);
  first.app.tap({ row: 0, column: 0 });
  await until(async () => { expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":1}'); });
  await first.shell.stop();
  await rm(p.outDir, { recursive: true, force: true });
  const second = await install(p);
  await shows(second.app, "count 1");
}, 30_000);

it("starts a renamed profile from initial in a new folder, and leaves the old folder on disk", async () => {
  const p = await keptProject();
  const first = await install(p);
  first.app.tap({ row: 0, column: 0 });
  await until(async () => { expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":1}'); });
  await first.shell.stop();
  const renamed = await install(p, "renamed-deck");
  await shows(renamed.app, "count 0");
  renamed.app.tap({ row: 0, column: 0 });
  await until(async () => { expect(await text(join(p.state, "renamed-deck/count.json"))).toBe('{"n":1}'); });
  expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":1}');
}, 30_000);

it("reports kept data outside the shape, starts from initial, and sets the old text aside at the first write", async () => {
  const p = await keptProject();
  await mkdir(join(p.state, "kept-deck"), { recursive: true });
  await writeFile(join(p.state, "kept-deck/count.json"), '{"n":"three"}');
  const running = await install(p);
  await shows(running.app, "count 0");
  expect(running.logs).toContain('[warn] count: what was kept does not fit its shape ($.n: expected an integer, got "three"); starting from its initial value');
  // Nothing on disk changes until the deck writes.
  expect(await text(join(p.state, "kept-deck/count.set-aside.json"))).toBeUndefined();
  expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":"three"}');
  running.app.tap({ row: 0, column: 0 });
  await until(async () => { expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":1}'); });
  expect(await text(join(p.state, "kept-deck/count.set-aside.json"))).toBe('{"n":"three"}');
}, 30_000);

it("drops and logs a write a run left behind after it worked, and the deck keeps running", async () => {
  const p = await keptProject();
  const running = await install(p);
  running.app.tap({ row: 0, column: 0 });
  await shows(running.app, "count 1");
  running.app.tap({ row: 0, column: 4 });
  await until(() => { expect(running.logs).toContain("[warn] count: a write from the run of leaveBehind was dropped: the run of leaveBehind has ended"); });
  running.app.tap({ row: 0, column: 0 });
  await shows(running.app, "count 2");
  await until(async () => { expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":2}'); });
  expect(running.logs.filter((line) => line.includes("exited") || line.includes("Unhandled") || line.includes("failed"))).toEqual([]);
}, 30_000);

it("keeps an ordinary snooze written by an accepted run during retirement before the successor loads", async () => {
  const p = await keptProject();
  const running = await install(p);
  await shows(running.app, "count 0");
  // The two numbers model the prior and snoozed moment without a due source.
  // The accepted run writes 100 and stays open, waiting to write 200.
  running.app.tap({ row: 0, column: 1 });
  await shows(running.app, "count 100");
  await until(async () => { expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":100}'); });
  freezeRetirement();
  await writeFile(p.deckModule, deckSource("pushed", p.release));
  expect((await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "kept-deck", timeoutMs: 10_000 })).code).toBe(0);
  await shows(running.app, "pushed loading");
  await writeFile(p.release, "");
  await shows(running.app, "pushed 200");
  expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":200}');
  expect(running.logs.filter(line => line.includes("could not be kept"))).toEqual([]);
}, 30_000);

it("hands over a save under way at the push: the successor loads it once it is kept, and no temporary file is left", async () => {
  const p = await keptProject();
  const saved = join(p.root, "saved");
  await writeFile(p.deckModule, deckSource("count", p.release, { holdSavesUntil: saved }));
  const running = await install(p);
  // Each save waits at its rename. The first lets the file exist; the second
  // is the save under way when the push is accepted.
  running.app.tap({ row: 0, column: 0 });
  await writeFile(saved, "");
  await until(async () => { expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":1}'); });
  await rm(saved);
  running.app.tap({ row: 0, column: 0 });
  await shows(running.app, "count 2");
  await until(async () => { expect((await readdir(join(p.state, "kept-deck"))).some((name) => name.endsWith(".tmp"))).toBe(true); });
  await writeFile(p.deckModule, deckSource("pushed", p.release));
  expect((await push(p)).code).toBe(0);
  // The successor is accepted, and waits for the files while the
  // predecessor's save is still under way. Its deck has retired, and the
  // worker can finish a save already issued within its retirement grace.
  expect(image(running.app, 0)).toContain(">pushed loading<");
  await writeFile(saved, "");
  await shows(running.app, "pushed 2");
  expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":2}');
  expect(await readdir(join(p.state, "kept-deck"))).toEqual(["count.json"]);
}, 30_000);

it("stops an old build whose save outlasts its grace: the successor loads the value kept before that save, and removes the save's temporary file", async () => {
  const p = await keptProject();
  const saved = join(p.root, "saved");
  await writeFile(p.deckModule, deckSource("count", p.release, { holdSavesUntil: saved }));
  const running = await install(p);
  running.app.tap({ row: 0, column: 0 });
  await writeFile(saved, "");
  await until(async () => { expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":1}'); });
  await rm(saved);
  // This save never finishes: it waits at its rename until the old build is stopped.
  running.app.tap({ row: 0, column: 0 });
  await until(async () => { expect((await readdir(join(p.state, "kept-deck"))).some((name) => name.endsWith(".tmp"))).toBe(true); });
  await writeFile(p.deckModule, deckSource("pushed", p.release));
  expect((await push(p)).code).toBe(0);
  await shows(running.app, "pushed 1");
  expect(running.logs).toContain("The replaced deck did not confirm it let go of its kept data: The deck worker exited 1.");
  expect(await readdir(join(p.state, "kept-deck"))).toEqual(["count.json"]);
  expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":1}');
}, 30_000);

it("leaves the files with the running build when a push is refused, and its writes still save", async () => {
  const p = await keptProject();
  const running = await install(p);
  running.app.tap({ row: 0, column: 0 });
  await until(async () => { expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":1}'); });
  // A build the shell refuses: its module throws when the plugin's worker,
  // whose home folder is the project's, loads it. Packing it does not.
  await writeFile(p.deckModule, `if (process.env["HOME"] === ${JSON.stringify(p.home)}) throw new Error("broken in the worker");\n${deckSource("broken", p.release)}`);
  const refused = await push(p);
  expect(refused.code).not.toBe(0);
  expect(refused.message).toMatch(/broken in the worker/);
  running.app.tap({ row: 0, column: 0 });
  await shows(running.app, "count 2");
  await until(async () => { expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":2}'); });
  expect(running.logs.filter((line) => line.includes("could not be kept"))).toEqual([]);
}, 30_000);

it("leaves the files with the running build when a push is refused after the running build was retired, and its writes still save", async () => {
  const p = await keptProject();
  const running = await install(p);
  running.app.tap({ row: 0, column: 0 });
  await until(async () => { expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":1}'); });
  // A build that mounts, so the shell retires the running build and replays
  // the new one, and then reports a failure in place of its replay. Only the
  // plugin's worker, whose home folder is the project's, does this.
  await writeFile(p.deckModule, `import { parentPort } from "node:worker_threads";
if (parentPort !== null && process.env["HOME"] === ${JSON.stringify(p.home)}) {
  const post = parentPort.postMessage.bind(parentPort);
  parentPort.postMessage = (message) => post(message?.type === "replayed" ? { type: "failed", reason: "refused at its replay" } : message);
}
${deckSource("refused", p.release)}`);
  const refused = await push(p);
  expect(refused.code).not.toBe(0);
  expect(refused.message).toMatch(/refused at its replay/);
  await shows(running.app, "count 1");
  running.app.tap({ row: 0, column: 0 });
  await shows(running.app, "count 2");
  await until(async () => { expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":2}'); });
  expect(running.logs.filter((line) => line.includes("could not be kept"))).toEqual([]);
}, 30_000);

it("hands the files on at each of two pushes in a row", async () => {
  const p = await keptProject();
  const running = await install(p);
  running.app.tap({ row: 0, column: 0 });
  await shows(running.app, "count 1");
  await writeFile(p.deckModule, deckSource("pushed", p.release));
  expect((await push(p)).code).toBe(0);
  await shows(running.app, "pushed 1");
  running.app.tap({ row: 0, column: 0 });
  await shows(running.app, "pushed 2");
  await writeFile(p.deckModule, deckSource("again", p.release));
  expect((await push(p)).code).toBe(0);
  await shows(running.app, "again 2");
  running.app.tap({ row: 0, column: 0 });
  await shows(running.app, "again 3");
  await until(async () => { expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":3}'); });
  expect(running.logs.filter((line) => line.includes("could not be kept") || line.includes("did not confirm"))).toEqual([]);
}, 45_000);

// The old build here is stopped at its one-second run grace, and that exit
// ends the wait for it to let go; the two-second bound on that wait is a
// backstop this push does not reach.
it("hands the files over once an old build that cannot answer is stopped at its grace, logs it, and holds a press made meanwhile until they load", async () => {
  const p = await keptProject();
  const running = await install(p);
  for (let tap = 0; tap < 3; tap += 1) running.app.tap({ row: 0, column: 0 });
  await until(async () => { expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":3}'); });
  // The old build's worker now answers nothing until the release file exists.
  running.app.tap({ row: 0, column: 2 });
  await writeFile(p.deckModule, deckSource("pushed", p.release));
  expect((await push(p)).code).toBe(0);
  await shows(running.app, "pushed loading");
  // A press while the new build waits for the files is held, not run
  // against initial and not dropped. The tap must land before the hand-over
  // for this to check the hold: the files have not loaded yet, and the old
  // build has not yet been stopped at its grace.
  running.app.tap({ row: 0, column: 0 });
  expect(image(running.app, 0)).toContain(">pushed loading<");
  expect(running.logs.filter((line) => line.includes("did not confirm"))).toEqual([]);
  await shows(running.app, "pushed 4");
  expect(running.logs).toContain("The replaced deck did not confirm it let go of its kept data: The deck worker exited 1.");
  await until(async () => { expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":4}'); });
  await writeFile(p.release, "");
}, 30_000);

it("gives the next build the files when the old build crashed before the push", async () => {
  const p = await keptProject();
  const running = await install(p);
  running.app.tap({ row: 0, column: 0 });
  running.app.tap({ row: 0, column: 0 });
  await until(async () => { expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":2}'); });
  running.app.tap({ row: 0, column: 3 });
  await until(() => { expect(running.logs.some((line) => line.includes("exited"))).toBe(true); });
  await writeFile(p.deckModule, deckSource("pushed", p.release));
  expect((await push(p)).code).toBe(0);
  await shows(running.app, "pushed 2");
  running.app.tap({ row: 0, column: 0 });
  await shows(running.app, "pushed 3");
  await until(async () => { expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":3}'); });
}, 30_000);

it("keeps two kept sources whose names differ only by case in separate files, across a restart", async () => {
  const p = await keptProject();
  await writeFile(join(p.root, "src/sources/count.ts"), `${SOURCE}\nexport const Count = defineKeptSource({ name: "Count", shape: { n: "integer" }, initial: { n: 0 } });\n`);
  await writeFile(p.deckModule, deckSource("count", p.release)
    .replace("count.patch(({ n }) => ({ n: n + 1 }))", "[count.patch(({ n }) => ({ n: n + 1 })), Count.patch(({ n }) => ({ n: n + 10 }))]")
    .replace('import { count } from "./sources/count.js";', 'import { count, Count } from "./sources/count.js";'));
  const first = await install(p);
  first.app.tap({ row: 0, column: 0 });
  first.app.tap({ row: 0, column: 0 });
  await shows(first.app, "count 2");
  await until(async () => {
    expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":2}');
    expect(await text(join(p.state, "kept-deck/_count.json"))).toBe('{"n":20}');
  });
  // On a volume that ignores case these are still two files.
  const names = await readdir(join(p.state, "kept-deck"));
  expect(new Set(names.map((name) => name.toLowerCase())).size).toBe(2);
  await first.shell.stop();
  const second = await start(p, first.stageDir, first.deck);
  await shows(second.app, "count 2");
  second.app.tap({ row: 0, column: 0 });
  await until(async () => { expect(await text(join(p.state, "kept-deck/_count.json"))).toBe('{"n":30}'); });
}, 30_000);

it("logs a failed write a run never awaited, and the deck keeps running", async () => {
  const p = await keptProject();
  const running = await install(p);
  await shows(running.app, "count 0");
  running.app.tap({ row: 0, column: 5 });
  await until(() => { expect(running.logs).toContain("[warn] count: a write from the run of fireAndForget failed: count: a write outside its shape was refused: $.n: expected an integer, got 1.5"); });
  running.app.tap({ row: 0, column: 0 });
  await shows(running.app, "count 1");
  await until(async () => { expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":1}'); });
  expect(running.logs.filter((line) => line.includes("exited") || line.includes("Unhandled"))).toEqual([]);
}, 30_000);

it("logs a write a run never awaited when HOME names no folder, so every kept source is unreadable, and the deck keeps running", async () => {
  const p = await keptProject();
  const running = await install(p, "kept-deck", { HOME: "", PATH });
  await shows(running.app, "count unavailable");
  running.app.tap({ row: 0, column: 5 });
  await until(() => { expect(running.logs.some((line) => line.includes("count: a write from the run of fireAndForget failed: count could not be read: The user's home folder cannot be found: HOME is empty."))).toBe(true); });
  running.app.tap({ row: 0, column: 0 });
  await until(() => { expect(running.logs.some((line) => line.includes("bump was not performed: count could not be read"))).toBe(true); });
  expect(running.logs.filter((line) => line.includes("exited") || line.includes("Unhandled"))).toEqual([]);
  expect(existsSync(join(p.state, "kept-deck"))).toBe(false);
}, 30_000);

// The old build here is blocked in a synchronous call when the push is
// accepted, which stopping it at its grace cannot cut short, so the push
// gives up waiting for it to let go instead of hanging, and the files are
// handed over while its thread is still alive. The test pins that the push
// completes and logs it within the push timeout, not the length of the bound. It runs no more deck
// code once it is stopped, so nothing it does can land after the hand-over.
it("gives up waiting, hands the files over and logs it when the old build is blocked in a synchronous call, rather than hanging the push", async () => {
  const p = await keptProject();
  const running = await install(p);
  running.app.tap({ row: 0, column: 0 });
  await until(async () => { expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":1}'); });
  running.app.tap({ row: 0, column: 6 });
  await writeFile(p.deckModule, deckSource("pushed", p.release));
  expect((await push(p)).code).toBe(0);
  await shows(running.app, "pushed 1");
  expect(running.logs).toContain("The replaced deck did not confirm it let go of its kept data: The deck worker did not answer released.");
  // The old build's thread is blocked until here, so reaching the bound is not a matter of how long it happens to sleep.
  await writeFile(p.release, "");
  running.app.tap({ row: 0, column: 0 });
  await shows(running.app, "pushed 2");
  await until(async () => { expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":2}'); });
}, 30_000);

it("hands the files over only once an old build that failed during the push has exited", async () => {
  const p = await keptProject();
  const failNow = join(p.root, "fail-now");
  const pidFile = join(p.root, "blocked.pid");
  await writeFile(p.deckModule, deckSource("count", p.release, { failAndBlock: { when: failNow, pid: pidFile } }));
  const running = await install(p);
  running.app.tap({ row: 0, column: 0 });
  await until(async () => { expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":1}'); });
  // The new build, once the plugin's worker loads it, tells the old build to
  // fail, and finishes loading only once the old build is blocked, so the
  // old build has failed, with its thread still alive, before commitment.
  await writeFile(p.deckModule, deckSource("pushed", p.release, { onLoad: { home: p.home, file: failNow, until: pidFile } }));
  expect((await push(p)).code).toBe(0);
  await shows(running.app, "pushed 1");
  // The successor loaded only after the old build's thread exited, which it
  // could do only after its blocking call had ended.
  const pid = Number((await readFile(pidFile, "utf8")).trim());
  expect(() => process.kill(pid, 0)).toThrow(/ESRCH/);
  expect(running.logs.some((line) => line.includes("failed while handing over"))).toBe(true);
}, 30_000);

/**
 * The kept-data folder is under the `HOME` the shell starts the deck worker
 * with, as the secret store's is. A HOME that names no absolute folder leaves
 * the kept sources unavailable, logged with what to set, and nothing is
 * written anywhere: not under the working directory, and not under another
 * home folder.
 */
it("keeps the data under the HOME the deck worker is started with", async () => {
  const p = await keptProject();
  const given = join(p.root, "given-home");
  await mkdir(given);
  const running = await install(p, "kept-deck", { HOME: given, PATH });
  running.app.tap({ row: 0, column: 0 });
  await until(async () => { expect(await text(join(given, ".local/state/liquideck-kept/kept-deck/count.json"))).toBe('{"n":1}'); });
  expect(existsSync(join(p.state, "kept-deck"))).toBe(false);
}, 30_000);

/** How a case names the deck worker's `HOME` from the folder a relative one should point to; `undefined` leaves it unset. */
type HomeFor = ((target: string) => string) | undefined;

it.each<[string, HomeFor, string]>([
  ["empty", () => "", "HOME is empty"],
  ["relative", (target) => relative(process.cwd(), target), "HOME is the relative path"],
  ["not set", undefined, "HOME is not set"],
])("leaves kept sources unavailable when the deck worker's HOME is %s, logs what to set, and writes nothing", async (_label, homeFor, seen) => {
  const p = await keptProject();
  // A relative HOME names this folder from the working directory, so a store
  // that wrongly used it would write here, inside the test's own project.
  const target = join(p.root, "relative-home");
  await mkdir(target);
  const env: NodeJS.ProcessEnv = homeFor === undefined ? { PATH } : { HOME: homeFor(target), PATH };
  const running = await install(p, "kept-deck", env);
  await shows(running.app, "count unavailable");
  const line = running.logs.find((each) => each.includes("count: could not be read:"));
  expect(line).toContain(seen);
  expect(line).toContain("Set HOME to the absolute path of the home folder the deck should use");
  running.app.tap({ row: 0, column: 0 });
  await until(() => { expect(running.logs.some((each) => each.includes("bump was not performed: count could not be read"))).toBe(true); });
  await shows(running.app, "count unavailable");
  expect(await readdir(target)).toEqual([]);
  expect(existsSync(join(p.state, "kept-deck"))).toBe(false);
}, 30_000);


it("keeps core-coalesced saves behind a zero-run push while independent successor input proceeds", async () => {
  const p = await keptProject();
  const saved = join(p.root, "saved");
  await writeFile(p.deckModule, deckSource("count", p.release, { holdSavesUntil: saved }));
  const running = await install(p);
  await shows(running.app, "count 0");
  running.app.tap({ row: 0, column: 0 });
  running.app.tap({ row: 0, column: 0 });
  running.app.tap({ row: 0, column: 0 });
  await shows(running.app, "count 3");
  freezeRetirement();
  const successor = deckSource("pushed", p.release)
    .replace('leaveBehind: action((_: undefined, { write }) => {', 'leaveBehind: action((_: undefined, { write }) => { console.info("ORDINARY_INPUT");');
  await writeFile(p.deckModule, successor);
  expect((await push(p)).code).toBe(0);
  await shows(running.app, "pushed loading");
  running.app.tap({ row: 0, column: 4 });
  await until(() => { expect(running.logs).toContain("[info] ORDINARY_INPUT"); });
  expect(image(running.app, 0)).toContain(">pushed loading<");
  await writeFile(saved, "");
  await shows(running.app, "pushed 3");
  expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":3}');
  expect(running.logs.filter(line => line.includes("could not be kept"))).toEqual([]);
}, 30_000);


it("loads a protected slot after the outgoing completion publishes and its writer releases", async () => {
  const p = await keptProject();
  const gate = join(p.root, "allow-completion");
  const directory = join(p.state, "kept-deck");
  const slot = join(directory, "light.undo.json");
  const old = JSON.stringify({ pending: { id: "old", at: EXPLICIT_UNDO_DEADLINE, data: {} } });
  await mkdir(directory, { recursive: true });
  await writeFile(slot, old);
  await writeFile(p.deckModule, deckSource("old", p.release, { undo: true, holdSavesUntil: gate }));
  const messages = vi.spyOn(Worker.prototype, "postMessage");
  const running = await install(p);
  await until(() => { expect(image(running.app, 7)).toContain(">undo owed<"); });
  const firstHold = messages.mock.calls.findIndex(([message]: readonly [unknown, ...unknown[]]) => isMessage(message, "hold"));
  const oldWorker = messages.mock.contexts[firstHold];
  if (!(oldWorker instanceof Worker)) throw new Error("The outgoing worker must hold the protected slot.");
  const nativeJoin = delayTermination(oldWorker);
  try {
    running.app.tap({ row: 0, column: 7 });
    await until(async () => { expect((await readdir(directory)).some(name => name.startsWith("light.undo.json.") && name.endsWith(".tmp"))).toBe(true); });
    freezeRetirement(true);
    await writeFile(p.deckModule, deckSource("pushed", p.release, { undo: true }));
    expect((await push(p)).code).toBe(0);
    await vi.advanceTimersByTimeAsync(1_000);
    await nativeJoin.started;
    await vi.advanceTimersByTimeAsync(2_000);
    await shows(running.app, "pushed 0");
    expect(image(running.app, 7)).toContain(">undo loading<");
    expect(await text(slot)).toBe(old);
    await writeFile(gate, "");
    await until(() => { expect(image(running.app, 7)).toContain(">undo ready<"); });
    expect(await text(slot)).toBe("{}");
    running.app.tap({ row: 0, column: 7 });
    await until(() => { expect(running.logs).toContain("[info] LIGHT_STARTED"); });
    await until(() => { expect(image(running.app, 7)).toContain(">undo owed<"); });
    expect(await text(slot)).not.toContain('"id":"old"');
  } finally {
    await writeFile(gate, "");
    await nativeJoin.finish();
    vi.restoreAllMocks(); vi.useRealTimers();
  }
}, 45_000);

it("forwards unknown profile evidence across pushes until a late old save finally releases", async () => {
  const p = await keptProject();
  const saved = join(p.root, "saved");
  await writeFile(p.deckModule, deckSource("old", p.release, { holdSavesUntil: saved }));
  const messages = vi.spyOn(Worker.prototype, "postMessage");
  const running = await install(p);
  await shows(running.app, "old 0");
  running.app.tap({ row: 0, column: 0 });
  await shows(running.app, "old 1");
  await until(async () => { expect((await readdir(join(p.state, "kept-deck"))).some(name => name.endsWith(".tmp"))).toBe(true); });
  // Preserve a genuinely live old writer, including its issued rename. The
  // native result remains owned even after the host's bounded join expires.
  const nativeJoin = Promise.withResolvers<number>();
  const terminating = Promise.withResolvers<undefined>();
  const holdIndex = messages.mock.calls.findIndex(([message]: readonly [unknown, ...unknown[]]) => typeof message === "object" && message !== null && "type" in message && message.type === "hold");
  const oldWorker = messages.mock.contexts[holdIndex];
  expect(oldWorker).toBeDefined();
  messages.mockClear();
  // eslint-disable-next-line @typescript-eslint/unbound-method -- Invoke the saved native method with its actual worker receiver during cleanup.
  const terminate = Worker.prototype.terminate;
  vi.spyOn(Worker.prototype, "terminate").mockImplementation(function(this: Worker) {
    if (this !== oldWorker) return terminate.call(this);
    terminating.resolve(undefined); return nativeJoin.promise;
  });
  try {
    freezeRetirement(true);
    await writeFile(p.deckModule, deckSource("pushed", p.release));
    expect((await push(p)).code).toBe(0);
    await vi.advanceTimersByTimeAsync(1_000);
    await terminating.promise;
    await vi.advanceTimersByTimeAsync(2_000);
    await shows(running.app, "pushed 0");
    running.app.tap({ row: 0, column: 0 });
    await shows(running.app, "pushed 1");
    running.app.tap({ row: 0, column: 0 });
    await shows(running.app, "pushed 2");
    await until(async () => { expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":2}'); });
    // The second push follows the failed bounded native join, while the
    // original result and live writer are still owned by the shell.
    await vi.advanceTimersByTimeAsync(10_000);
    await writeFile(p.deckModule, deckSource("again", p.release));
    expect((await push(p)).code).toBe(0);
    await shows(running.app, "again 2");
    const holds = messages.mock.calls.map(([message]: readonly [unknown, ...unknown[]]) => message)
      .filter((message): message is { readonly type: string; readonly confirmed: boolean; readonly receipt: unknown } => typeof message === "object" && message !== null && "type" in message && message.type === "hold" && "confirmed" in message && "receipt" in message);
    expect(holds).toHaveLength(2);
    expect(holds.every(message => !message.confirmed && message.receipt === "unknown")).toBe(true);
    expect(running.logs).toContain("kept data: previous worker did not confirm release; handing over with unconfirmed saves");
    // A late rename can still replace newer data. Confirmation does not resave
    // held memory or issue a false receipt for the overwritten successor save.
    await writeFile(saved, "");
    await until(async () => { expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":1}'); });
    await until(() => { expect(messages.mock.calls.some(([message]: readonly [unknown, ...unknown[]]) => typeof message === "object" && message !== null && "type" in message && message.type === "invalidateKeptReceipt")).toBe(true); });
    expect(image(running.app, 0)).toContain(">again 2<");
    if (oldWorker !== undefined) nativeJoin.resolve(await terminate.call(oldWorker));
    vi.restoreAllMocks(); vi.useRealTimers();
    await running.shell.stop();
    const restarted = await start(p, running.stageDir, running.deck);
    await shows(restarted.app, "again 1");
  } finally {
    await writeFile(saved, "");
    if (oldWorker !== undefined) nativeJoin.resolve(await terminate.call(oldWorker));
    vi.restoreAllMocks(); vi.useRealTimers();
  }
}, 45_000);

it("starts a fresh shell without the old ownership record after an unconfirmed shutdown", async () => {
  const p = await keptProject();
  const saved = join(p.root, "saved");
  await writeFile(p.deckModule, deckSource("old", p.release, { holdSavesUntil: saved }));
  const messages = vi.spyOn(Worker.prototype, "postMessage");
  const running = await install(p);
  await shows(running.app, "old 0");
  const firstHold = messages.mock.calls.findIndex(([message]: readonly [unknown, ...unknown[]]) => typeof message === "object" && message !== null && "type" in message && message.type === "hold");
  const oldWorker = messages.mock.contexts[firstHold];
  if (!(oldWorker instanceof Worker)) throw new Error("The first build must hold the files before accepting a save.");
  const nativeJoin = delayTermination(oldWorker);
  const folder = join(p.state, "kept-deck");
  const file = join(folder, "count.json");
  try {
    running.app.tap({ row: 0, column: 0 });
    await shows(running.app, "old 1");
    await until(async () => { expect((await readdir(folder)).filter(name => name.endsWith(".tmp"))).toHaveLength(1); });
    freezeRetirement(true);
    await writeFile(p.deckModule, deckSource("pushed", p.release));
    expect((await push(p)).code).toBe(0);
    await vi.advanceTimersByTimeAsync(1_000);
    await nativeJoin.started;
    await vi.advanceTimersByTimeAsync(2_000);
    await shows(running.app, "pushed 0");
    running.app.tap({ row: 0, column: 0 });
    running.app.tap({ row: 0, column: 0 });
    await shows(running.app, "pushed 2");
    await until(async () => { expect(await text(file)).toBe('{"n":2}'); });
    expect(messages.mock.calls.map(([message]: readonly [unknown, ...unknown[]]) => message)).toContainEqual({ type: "hold", receipt: "unknown", inherited: true, confirmed: false });
    expect(running.logs).toContain("kept data: previous worker did not confirm release; handing over with unconfirmed saves");
    // Expire the first join, then the shutdown retry, keeping the same old
    // worker and its genuine pending rename alive across the new shell.
    await vi.advanceTimersByTimeAsync(10_000);
    await until(() => { expect(running.logs.some(line => line.includes("Failed to retire a retired deck worker:") && line.includes("did not terminate within 10 seconds"))).toBe(true); });
    const joinTimers = () => vi.mocked(setTimeout).mock.calls.filter(([, ms]) => ms === 10_000).length;
    const beforeShutdown = joinTimers();
    const stopped = expect(running.shell.stop()).rejects.toThrow("Shell shutdown could not reclaim every owned worker.");
    // Shutdown first joins pending filesystem lifecycle work. Do not move its
    // native-join clock until that work has actually registered the retry.
    await until(() => { expect(joinTimers()).toBeGreaterThan(beforeShutdown); });
    await vi.advanceTimersByTimeAsync(10_000);
    await stopped;
    expect((await readdir(folder)).filter(name => name.endsWith(".tmp"))).toHaveLength(1);
    messages.mockClear();
    const restarted = await start(p, running.stageDir, running.deck);
    await shows(restarted.app, "pushed 2");
    // The new shell has neither inherited history nor an uncertainty record.
    // It authorizes the first holder's sweep even with the old join outstanding.
    expect(messages.mock.calls.map(([message]: readonly [unknown, ...unknown[]]) => message)).toContainEqual({ type: "hold", receipt: "unknown", inherited: false, confirmed: true });
    expect(await readdir(folder)).toEqual(["count.json"]);
    expect(restarted.logs.filter(line => line.includes("unconfirmed saves"))).toEqual([]);
    await writeFile(saved, "");
    await until(() => { expect(running.logs.some(line => line.includes("count: could not be kept:") && line.includes("ENOENT"))).toBe(true); });
    expect(await text(file)).toBe('{"n":2}');
    expect(image(restarted.app, 0)).toContain(">pushed 2<");
  } finally {
    await writeFile(saved, "");
    await nativeJoin.finish();
    vi.restoreAllMocks(); vi.useRealTimers();
  }
}, 45_000);

/** Every message the shell has posted to a worker since the spy was last cleared. */
function posted(messages: { readonly mock: { readonly calls: readonly (readonly unknown[])[] } }): unknown[] {
  return messages.mock.calls.map(([message]) => message);
}

/** Whether a posted message is of `type`. */
function isMessage(message: unknown, type: string): boolean {
  return typeof message === "object" && message !== null && "type" in message && message.type === type;
}

/** What a save or a load would change: the kept file's identity and time, the files beside it and this build's trace. */
async function storageAt(folder: string, trace: string) {
  const file = await stat(join(folder, "count.json"));
  return { inode: file.ino, modified: file.mtimeMs, files: (await readdir(folder)).sort(), trace: await text(trace) };
}

/** The warning §3 specifies when an unconfirmed predecessor's release is confirmed. */
const CONFIRMED_LATE = "[warn] count: a previous build may have overwritten this source's saved data; held data was not resaved; check the saved value and redo the change if needed";

it("keeps held data, unknown provenance and the old save across a replug while an old build's release is unconfirmed, and warns only once that release is confirmed", async () => {
  const p = await keptProject();
  const saved = join(p.root, "saved");
  const trace = join(p.root, "trace");
  const folder = join(p.state, "kept-deck");
  const file = join(folder, "count.json");
  await writeFile(p.deckModule, deckSource("old", p.release, { holdSavesUntil: saved }));
  const messages = vi.spyOn(Worker.prototype, "postMessage");
  const running = await install(p);
  await shows(running.app, "old 0");
  const firstHold = messages.mock.calls.findIndex(([message]: readonly [unknown, ...unknown[]]) => isMessage(message, "hold"));
  const oldWorker = messages.mock.contexts[firstHold];
  if (!(oldWorker instanceof Worker)) throw new Error("The first build must hold the files before accepting a save.");
  const nativeJoin = delayTermination(oldWorker);
  try {
    // Old save 1 is issued and held at its rename.
    running.app.tap({ row: 0, column: 0 });
    await shows(running.app, "old 1");
    await until(async () => { expect((await readdir(folder)).filter(name => name.endsWith(".tmp"))).toHaveLength(1); });
    freezeRetirement(true);
    await writeFile(p.deckModule, deckSource("pushed", p.release, { traceKept: { folder, trace } }));
    expect((await push(p)).code).toBe(0);
    // One second of retirement, then the two-second release bound, with the
    // old worker's native join still unconfirmed.
    await vi.advanceTimersByTimeAsync(1_000);
    await nativeJoin.started;
    await vi.advanceTimersByTimeAsync(2_000);
    await shows(running.app, "pushed 0");
    running.app.tap({ row: 0, column: 0 });
    running.app.tap({ row: 0, column: 0 });
    await shows(running.app, "pushed 2");
    await until(async () => { expect(await text(file)).toBe('{"n":2}'); });
    expect(posted(messages)).toContainEqual({ type: "hold", receipt: "unknown", inherited: true, confirmed: false });
    expect(running.logs).toContain("kept data: previous worker did not confirm release; handing over with unconfirmed saves");
    // At four seconds, replug without replacing the shell or either worker.
    await vi.advanceTimersByTimeAsync(1_000);
    const beforeReplug = await storageAt(folder, trace);
    expect(beforeReplug.files.filter(name => name.endsWith(".tmp"))).toHaveLength(1);
    // The trace has caught this build's load and its save of 2, so an empty
    // change across the replug means no load or save, not a blind trace.
    expect(beforeReplug.trace?.startsWith("read count.json\n")).toBe(true);
    expect(beforeReplug.trace?.split("\n")).toContain("write count.json");
    messages.mockClear();
    const drawn = vi.spyOn(running.app, "setKeyImage");
    const counter = running.app.slotAt({ kind: "key", row: 0, column: 0 });
    running.app.replug();
    // A replug shows every key again; once the counter is drawn again the deck has handled it.
    await until(() => { expect(drawn.mock.calls.some(([slot]) => slot === counter)).toBe(true); });
    expect(image(running.app, 0)).toContain(">pushed 2<");
    // No load, no save and no new hand-over or evidence message: provenance
    // stays unknown and the old temporary save is still there.
    expect(await storageAt(folder, trace)).toEqual(beforeReplug);
    expect(posted(messages).filter(message => isMessage(message, "hold") || isMessage(message, "invalidateKeptReceipt"))).toEqual([]);
    expect(running.logs).not.toContain(CONFIRMED_LATE);
    // Permit the old rename, so the old build confirms its release.
    await writeFile(saved, "");
    await until(async () => { expect(await text(file)).toBe('{"n":1}'); });
    await until(() => { expect(running.logs).toContain(CONFIRMED_LATE); });
    expect(running.logs.filter(line => line === CONFIRMED_LATE)).toHaveLength(1);
    expect(posted(messages).filter(message => isMessage(message, "invalidateKeptReceipt"))).toHaveLength(1);
    // Held data is not resaved: the picture stays 2 and disk stays 1.
    expect(image(running.app, 0)).toContain(">pushed 2<");
    expect(await text(trace)).toBe(beforeReplug.trace);
    expect(await text(file)).toBe('{"n":1}');
  } finally {
    await writeFile(saved, "");
    await nativeJoin.finish();
    vi.restoreAllMocks(); vi.useRealTimers();
  }
}, 45_000);

it("starts a reinstalled shell from the stored value, with no inherited uncertainty, pending invalidation or repair, after shutdown could not confirm an old build's release", async () => {
  const p = await keptProject();
  const saved = join(p.root, "saved");
  const trace = join(p.root, "trace");
  const folder = join(p.state, "kept-deck");
  const file = join(folder, "count.json");
  await writeFile(p.deckModule, deckSource("old", p.release, { holdSavesUntil: saved }));
  const messages = vi.spyOn(Worker.prototype, "postMessage");
  const running = await install(p);
  await shows(running.app, "old 0");
  const firstHold = messages.mock.calls.findIndex(([message]: readonly [unknown, ...unknown[]]) => isMessage(message, "hold"));
  const oldWorker = messages.mock.contexts[firstHold];
  if (!(oldWorker instanceof Worker)) throw new Error("The first build must hold the files before accepting a save.");
  const nativeJoin = delayTermination(oldWorker);
  try {
    running.app.tap({ row: 0, column: 0 });
    await shows(running.app, "old 1");
    await until(async () => { expect((await readdir(folder)).filter(name => name.endsWith(".tmp"))).toHaveLength(1); });
    freezeRetirement(true);
    await writeFile(p.deckModule, deckSource("pushed", p.release));
    expect((await push(p)).code).toBe(0);
    await vi.advanceTimersByTimeAsync(1_000);
    await nativeJoin.started;
    await vi.advanceTimersByTimeAsync(2_000);
    await shows(running.app, "pushed 0");
    running.app.tap({ row: 0, column: 0 });
    running.app.tap({ row: 0, column: 0 });
    await shows(running.app, "pushed 2");
    await until(async () => { expect(await text(file)).toBe('{"n":2}'); });
    expect(posted(messages)).toContainEqual({ type: "hold", receipt: "unknown", inherited: true, confirmed: false });
    // At four seconds, shut the shell down while the old join is unconfirmed.
    await vi.advanceTimersByTimeAsync(1_000);
    const joinTimers = () => vi.mocked(setTimeout).mock.calls.filter(([, ms]) => ms === 10_000).length;
    const beforeShutdown = joinTimers();
    const stopped = expect(running.shell.stop()).rejects.toThrow("Shell shutdown could not reclaim every owned worker.");
    // Shutdown first lets the push's own bounded join end: ten seconds from
    // one second, failing at eleven. Only then does it retry, with a bound of
    // its own; move the clock past that bound once the retry has begun.
    await vi.advanceTimersByTimeAsync(7_000);
    await until(() => { expect(running.logs.some(line => line.includes("Failed to retire a retired deck worker:") && line.includes("did not terminate within 10 seconds"))).toBe(true); });
    await until(() => { expect(joinTimers()).toBeGreaterThan(beforeShutdown); });
    await vi.advanceTimersByTimeAsync(10_000);
    await stopped;
    expect(running.logs.some(line => line.includes("Failed to stop an owned deck worker:") && line.includes("did not terminate within 10 seconds"))).toBe(true);
    expect((await readdir(folder)).filter(name => name.endsWith(".tmp"))).toHaveLength(1);
    // Reinstall: remove the installed bundle, pack a build labelled
    // `reinstalled` under the same profile and home, and start a fresh shell.
    await rm(p.outDir, { recursive: true, force: true });
    await writeFile(p.deckModule, deckSource("reinstalled", p.release, { traceKept: { folder, trace } }));
    messages.mockClear();
    const reinstalled = await install(p);
    await shows(reinstalled.app, "reinstalled 2");
    // No inherited uncertainty: a first holder, confirmed, that may sweep.
    expect(posted(messages).filter(message => isMessage(message, "hold"))).toEqual([{ type: "hold", receipt: "unknown", inherited: false, confirmed: true }]);
    await until(async () => { expect(await readdir(folder)).toEqual(["count.json"]); });
    expect(reinstalled.logs.filter(line => line.includes("unconfirmed saves"))).toEqual([]);
    // The old worker is deliberately still alive. Its rename now finds its
    // temporary file swept, and disk keeps the stored 2.
    await writeFile(saved, "");
    await until(() => { expect(running.logs.some(line => line.includes("count: could not be kept:") && line.includes("ENOENT"))).toBe(true); });
    expect(await text(file)).toBe('{"n":2}');
    expect(image(reinstalled.app, 0)).toContain(">reinstalled 2<");
    // No pending invalidation reached the fresh shell, and reinstall caused no
    // action or repair save: this build only loaded.
    expect(posted(messages).filter(message => isMessage(message, "invalidateKeptReceipt"))).toEqual([]);
    expect(reinstalled.logs.filter(line => line.includes("may have overwritten"))).toEqual([]);
    expect(await text(trace)).toBe("read count.json\n");
  } finally {
    await writeFile(saved, "");
    await nativeJoin.finish();
    vi.restoreAllMocks(); vi.useRealTimers();
  }
}, 60_000);

it("restarts during the retirement drain with only the issued save, refusing the core-queued save", async () => {
  const p = await keptProject();
  const saved = join(p.root, "saved");
  await writeFile(p.deckModule, deckSource("old", p.release, { holdSavesUntil: saved }));
  const messages = vi.spyOn(Worker.prototype, "postMessage");
  const running = await install(p);
  await shows(running.app, "old 0");
  const firstHold = messages.mock.calls.findIndex(([message]: readonly [unknown, ...unknown[]]) => typeof message === "object" && message !== null && "type" in message && message.type === "hold");
  const oldWorker = messages.mock.contexts[firstHold];
  if (!(oldWorker instanceof Worker)) throw new Error("The first build must hold the files before accepting a save.");
  const nativeJoin = delayTermination(oldWorker);
  const file = join(p.state, "kept-deck/count.json");
  try {
    for (let tap = 0; tap < 3; tap += 1) running.app.tap({ row: 0, column: 0 });
    await shows(running.app, "old 3");
    await until(async () => { expect((await readdir(join(p.state, "kept-deck"))).some(name => name.endsWith(".tmp"))).toBe(true); });
    freezeRetirement(true);
    await writeFile(p.deckModule, deckSource("pushed", p.release));
    expect((await push(p)).code).toBe(0);
    await shows(running.app, "pushed loading");
    const stopped = running.shell.stop();
    await nativeJoin.started;
    await until(() => { expect(running.logs).toContain("[warn] count: could not be kept: the deck stopped before its queued save"); });
    // Stop has refused the queued value 3. Permit the already-issued value 1
    // to reach disk before native termination; shutdown adds no drain grace.
    await writeFile(saved, "");
    await until(async () => { expect(await text(file)).toBe('{"n":1}'); });
    await nativeJoin.finish();
    await stopped;
    expect(running.logs).not.toContain("kept data: save drain reached the retirement deadline; some accepted changes may not have been saved");
    vi.restoreAllMocks(); vi.useRealTimers();
    const restarted = await start(p, running.stageDir, running.deck);
    await shows(restarted.app, "pushed 1");
    expect(await text(file)).toBe('{"n":1}');
  } finally {
    await writeFile(saved, "");
    await nativeJoin.finish();
    vi.restoreAllMocks(); vi.useRealTimers();
  }
}, 45_000);
