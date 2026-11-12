/**
 * Kept sources through the real plugin shell and the emulated Stream Deck
 * app, with a temporary home folder. Every expectation comes from
 * `docs/research/kept-sources.md`:
 *
 * - §3: one JSON file per kept source at
 *   `~/.local/state/liquideck/<profile name>/<name>.json`, holding the data
 *   and only the data; what survives a restart, a replug, a push and a
 *   reinstall; a renamed profile starts fresh and leaves the old folder on
 *   disk; the push hand-over, in which the predecessor's writes after
 *   commitment are dropped and logged and the successor shows what the
 *   predecessor last kept.
 * - §6: data outside the shape starts from `initial`, is logged, and is set
 *   aside as `<name>.set-aside.json` at the first write.
 *
 * @see ../../../../docs/research/kept-sources.md
 */
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { emulateStreamDeckApp, profileLayout, type EmulatedStreamDeckApp } from "@liquideck/stream-deck-app";
import { afterEach, expect, it } from "vitest";

import { packDeck } from "../../src/pack/pack-deck.js";
import type { ProfileKey } from "../../src/live/live-folder.js";
import { pushDeck } from "../../src/live/push.js";
import { startShell } from "../../src/live/shell.js";
import { useTemporaryHome } from "../temporary-home.js";

// Workers, plugin processes and children started here never see the home folder of whoever runs the tests.
useTemporaryHome();

const sample = new URL("../../../../examples/sample-deck", import.meta.url).pathname;
const PATH = "/usr/bin:/bin:/usr/sbin:/sbin";
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const stop of cleanup.splice(0).reverse()) await stop(); });

const ts = String.raw;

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
  return ts`
import { execSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { STREAM_DECK_PLUS_XL, action, at, defineActions, defineDeck, key, page } from "@liquideck/core";
${holdSaves}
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

export default defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("Home", [at(0, 0, counter), at(0, 1, handing), at(0, 2, blocking), at(0, 3, crashing), at(0, 4, leaving), at(0, 5, forgetting), at(0, 6, nativelyBlocking)])] });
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
  return { root, deckModule, release, home, outDir, state: join(home, ".local/state/liquideck") };
}

type Project = Awaited<ReturnType<typeof keptProject>>;

/** Pack the project as `profileName`, then start a shell on an emulated app that installs it: a fresh plugin process. */
async function install(p: Project, profileName = "kept-deck", env: NodeJS.ProcessEnv = { HOME: p.home, PATH }) {
  const packed = await packDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName });
  return start(p, packed.stageDir, packed.deck, env);
}

/** Start a shell from a packed stage, as the app starting the plugin does, with the deck worker's environment `env`; resolves once the deck has mounted unless `mounts` is false. */
async function start(p: Project, stageDir: string, deck: Parameters<typeof profileLayout>[0], env: NodeJS.ProcessEnv = { HOME: p.home, PATH }, mounts = true) {
  const options = JSON.parse(await readFile(join(stageDir, "bin/live.json"), "utf8")) as { folder: string; profileKey: ProfileKey };
  const app = emulateStreamDeckApp({ profile: profileLayout(deck), collapseInstallWait: true });
  const logs: string[] = [];
  const shell = await startShell(app, { ...options, env, log: (line) => { logs.push(line); } });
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

/** Push the project's deck module as it now stands. */
async function push(p: Project) {
  return pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "kept-deck", timeoutMs: 10_000 });
}

/** Read a file's text, or `undefined` when there is none. */
async function text(path: string): Promise<string | undefined> {
  return existsSync(path) ? readFile(path, "utf8") : undefined;
}

it("keeps the data, and only the data, as JSON in ~/.local/state/liquideck/<profile name>/<name>.json, written at the press", async () => {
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

it("hands kept data over at a push: a write in the predecessor after commitment is dropped and logged, and the successor shows the predecessor's last kept value", async () => {
  const p = await keptProject();
  const running = await install(p);
  await shows(running.app, "count 0");
  // The predecessor's run writes 100 and stays open, waiting to write 200.
  running.app.tap({ row: 0, column: 1 });
  await shows(running.app, "count 100");
  await until(async () => { expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":100}'); });
  await writeFile(p.deckModule, deckSource("pushed", p.release));
  expect((await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "kept-deck", timeoutMs: 10_000 })).code).toBe(0);
  // The successor loads only once it holds the kept data, which is after the
  // predecessor has let go of it.
  await shows(running.app, "pushed 100");
  // Within its one-second grace, the detached predecessor's run writes 200.
  await writeFile(p.release, "");
  await until(() => { expect(running.logs).toContain("[warn] count: could not be kept: another build of the deck holds its kept data now"); });
  expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":100}');
  expect(image(running.app, 0)).toContain(">pushed 100<");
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
  // predecessor's save is still under way; the predecessor is not stopped
  // until that save is kept, within its one-second grace.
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

it("leaves the files with the running build when a push is refused after the running build was detached, and its writes still save", async () => {
  const p = await keptProject();
  const running = await install(p);
  running.app.tap({ row: 0, column: 0 });
  await until(async () => { expect(await text(join(p.state, "kept-deck/count.json"))).toBe('{"n":1}'); });
  // A build that mounts, so the shell detaches the running build and replays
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
  await until(async () => { expect(await text(join(given, ".local/state/liquideck/kept-deck/count.json"))).toBe('{"n":1}'); });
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
