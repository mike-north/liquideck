/**
 * Due work through the real plugin shell and the emulated Stream Deck app,
 * with a temporary home folder: work a kept source has due survives a
 * restart and a push, is performed once, and a failure is tried again at
 * the next start only. Every expectation comes from
 * `docs/research/owed-work.md`:
 *
 * - §4 "When the deck performs it": work already past when the deck loads
 *   what was kept is performed at once; only the holder of the kept data
 *   performs due work, so a candidate build performs nothing until it is
 *   committed, a refused candidate never does, and a predecessor that has
 *   let go of the kept data does not.
 * - §4 "Failures": a moment is not performed twice while the deck runs;
 *   work still due after a failed run is performed again at the next start.
 * - §5, the plugin layer: restart with file-backed kept data whose end has
 *   passed, the end is performed once, and not again after a second
 *   restart; push mid-timer, the successor performs the end once and the
 *   predecessor does not; a refused candidate performs nothing.
 *
 * The deck's end action appends its build's label to a file in the project,
 * so each test reads which build performed the end, and how often.
 *
 * @see ../../../../docs/research/owed-work.md
 * @see ../../../../docs/research/kept-sources.md
 */
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

/** A focus timer's end long past: what a restart after the end finds kept. */
const PAST_END = { endsAt: "2020-01-01T00:00:00.000Z" };

/** Poll for an observable outcome, bounded without assuming worker startup speed. */
async function until(assertion: () => void | Promise<void>): Promise<void> {
  await expect.poll(async () => { await assertion(); return true; }, { timeout: 15_000 }).toBe(true);
}

/** Wait on the real clock, for a check that something does not happen. */
const pause = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * A deck of three keys around a focus timer, labelled `label`. Its end,
 * `endFocus`, is due at `endsAt` unless ended; it appends `label` to the
 * file at `ends`, then fails while the file at `failing` exists, and its
 * expected change sets `ended`. The key at (0, 0) reads the timer and shows
 * `<label> <state>`; a tap starts it to end `startMs` from now. The key at
 * (0, 1) starts a run that waits for the file at `release`, then writes an
 * end already past.
 */
function deckSource(label: string, files: { readonly ends: string; readonly failing: string; readonly release: string }, startMs = 60_000): string {
  return ts`
import { appendFileSync, existsSync } from "node:fs";
import { STREAM_DECK_PLUS_XL, action, at, defineActions, defineDeck, defineKeptSource, key, page, type DueWork } from "@liquideck/core";

export const focus = defineKeptSource({
  name: "focus",
  shape: { "endsAt?": "date", "ended?": "boolean" },
  initial: { endsAt: undefined, ended: undefined },
  due: ({ endsAt, ended }): DueWork | undefined => (endsAt === undefined || ended === true ? undefined : { at: endsAt, perform: () => endFocus() }),
});

const { endFocus, startFocus, endAfterRelease } = defineActions({
  endFocus: action((_: undefined) => {
    appendFileSync(${JSON.stringify(files.ends)}, ${JSON.stringify(`${label}\n`)});
    if (existsSync(${JSON.stringify(files.failing)})) throw new Error("the Shortcut failed");
    return undefined;
  }, { expect: () => focus.patch((timer) => ({ ...timer, ended: true })) }),
  startFocus: action((_: Date) => undefined, { expect: (endsAt) => focus.patch(() => ({ endsAt, ended: undefined })) }),
  endAfterRelease: action(async (_: undefined, { write, signal }) => {
    while (!existsSync(${JSON.stringify(files.release)}) && !signal.aborted) await new Promise((resolve) => setTimeout(resolve, 10));
    await write(focus, () => ({ endsAt: new Date("2020-01-01T00:00:00.000Z"), ended: undefined }));
  }),
});

const timer = key({
  read: (view) => ({ timer: view.data(focus).value, now: view.now }),
  show: ({ timer }) => ({ type: "text", x: 72, y: 72, children: [${JSON.stringify(label)} + " " + (timer === undefined ? "loading" : timer.ended === true ? "ended" : timer.endsAt === undefined ? "stopped" : "running")] }),
  tap: ({ now }) => startFocus(new Date(now.getTime() + ${String(startMs)})),
});
const ending = key({ show: () => ({ type: "text", x: 72, y: 72, children: ["end after release"] }), tap: endAfterRelease() });

export default defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("Home", [at(0, 0, timer), at(0, 1, ending)])] });
`;
}

/** A disposable project for the deck above, with the sample's installed dependencies and its own home folder. */
async function focusProject() {
  const root = await mkdtemp(join(tmpdir(), "due-project-"));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  await symlink(join(sample, "node_modules"), join(root, "node_modules"), "dir");
  await writeFile(join(root, "package.json"), JSON.stringify({ name: "due-deck", type: "module" }));
  await mkdir(join(root, "src"), { recursive: true });
  const files = { ends: join(root, "ends"), failing: join(root, "failing"), release: join(root, "release") };
  const deckModule = join(root, "src/deck.ts");
  await writeFile(deckModule, deckSource("first", files));
  const home = join(root, "home");
  await mkdir(home);
  const kept = join(home, ".local/state/liquideck/due-deck");
  return { root, deckModule, files, home, outDir: join(root, "dist"), focusFile: join(kept, "focus.json"), kept };
}

type Project = Awaited<ReturnType<typeof focusProject>>;

/** Keep `data` for the focus timer, as an earlier run of the deck would have. */
async function keptBefore(p: Project, data: unknown): Promise<void> {
  await mkdir(p.kept, { recursive: true });
  await writeFile(p.focusFile, JSON.stringify(data));
}

/** Pack the project, then start a shell on an emulated app that installs it: a fresh plugin process. */
async function install(p: Project) {
  const packed = await packDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "due-deck" });
  return start(p, packed.stageDir, packed.deck);
}

/** Start a shell from a packed stage, as the app starting the plugin does; resolves once the deck has mounted. */
async function start(p: Project, stageDir: string, deck: Parameters<typeof profileLayout>[0]) {
  const options = JSON.parse(await readFile(join(stageDir, "bin/live.json"), "utf8")) as { folder: string; profileKey: ProfileKey };
  const app = emulateStreamDeckApp({ profile: profileLayout(deck), collapseInstallWait: true });
  const logs: string[] = [];
  const shell = await startShell(app, { ...options, env: { HOME: p.home, PATH }, log: (line) => { logs.push(line); } });
  cleanup.push(() => shell.stop());
  app.install();
  await until(() => { expect(image(app, 1)).toContain(">end after release<"); });
  return { app, shell, logs, stageDir, deck };
}

/** Decode the SVG the seam sends for a key, so assertions name the label a user sees. */
function image(app: EmulatedStreamDeckApp, column: number): string {
  return Buffer.from((app.imageAt(app.slotAt({ kind: "key", row: 0, column })) ?? "").split(",")[1] ?? "", "base64").toString("utf8");
}

/** Wait until the timer key shows `text`. */
async function shows(app: EmulatedStreamDeckApp, text: string): Promise<void> {
  await until(() => { expect(image(app, 0)).toContain(`>${text}<`); });
}

/** Push the project's deck module as it now stands. */
function push(p: Project) {
  return pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "due-deck", timeoutMs: 10_000 });
}

/** Which builds performed the end, in order. */
async function ends(p: Project): Promise<string[]> {
  return existsSync(p.files.ends) ? (await readFile(p.files.ends, "utf8")).split("\n").filter((line) => line !== "") : [];
}

it("performs an end that passed while the plugin was stopped once, late, when it starts, and not again after a second restart", async () => {
  const p = await focusProject();
  await keptBefore(p, PAST_END);
  const first = await install(p);
  await shows(first.app, "first ended");
  await until(async () => { expect(await ends(p)).toEqual(["first"]); });
  expect(first.logs.some((line) => line.startsWith("[warn] focus: what was due at 2020-01-01T00:00:00.000Z was performed late, at "))).toBe(true);
  await until(async () => { expect(JSON.parse(await readFile(p.focusFile, "utf8"))).toEqual({ endsAt: "2020-01-01T00:00:00.000Z", ended: true }); });
  await first.shell.stop();
  const second = await start(p, first.stageDir, first.deck);
  await shows(second.app, "first ended");
  await pause(500);
  expect(await ends(p)).toEqual(["first"]);
}, 30_000);

it("performs an end that falls due while the plugin runs, on time", async () => {
  const p = await focusProject();
  await writeFile(p.deckModule, deckSource("first", p.files, 1_500));
  const running = await install(p);
  await shows(running.app, "first stopped");
  running.app.tap({ row: 0, column: 0 });
  await shows(running.app, "first running");
  expect(await ends(p)).toEqual([]);
  await shows(running.app, "first ended");
  await pause(500);
  await until(async () => { expect(await ends(p)).toEqual(["first"]); });
  expect(running.logs.filter((line) => line.includes("performed late"))).toEqual([]);
}, 30_000);

it("hands an end that is not yet due over at a push: the successor performs it once, and the predecessor does not", async () => {
  const p = await focusProject();
  // Long enough that the push is accepted well before the end.
  await writeFile(p.deckModule, deckSource("first", p.files, 8_000));
  const running = await install(p);
  running.app.tap({ row: 0, column: 0 });
  await shows(running.app, "first running");
  const startedAt = Date.now();
  await until(async () => { expect(existsSync(p.focusFile) && (JSON.parse(await readFile(p.focusFile, "utf8")) as { endsAt?: string }).endsAt !== undefined).toBe(true); });
  await writeFile(p.deckModule, deckSource("pushed", p.files, 8_000));
  expect((await push(p)).code).toBe(0);
  await shows(running.app, "pushed running");
  expect(Date.now() - startedAt).toBeLessThan(8_000);
  await shows(running.app, "pushed ended");
  await pause(500);
  await until(async () => { expect(await ends(p)).toEqual(["pushed"]); });
}, 30_000);

it("does not perform due work in a predecessor that has let go of the kept data: its change could not be kept, so the work stays with the deck that holds the data", async () => {
  const p = await focusProject();
  const running = await install(p);
  await shows(running.app, "first stopped");
  // The predecessor's run waits, then, within its one-second grace after the
  // push, writes an end already past, which makes the end due in it.
  running.app.tap({ row: 0, column: 1 });
  await writeFile(p.deckModule, deckSource("pushed", p.files));
  expect((await push(p)).code).toBe(0);
  await shows(running.app, "pushed stopped");
  await writeFile(p.files.release, "");
  await until(() => { expect(running.logs).toContain("[warn] focus: could not be kept: another build of the deck holds its kept data now"); });
  await until(() => { expect(running.logs).toContain("[warn] focus: what was due at 2020-01-01T00:00:00.000Z was not performed: focus could not be kept: another build of the deck holds its kept data now"); });
  await pause(500);
  expect(await ends(p)).toEqual([]);
  expect(running.logs.filter((line) => line.includes("performed late"))).toEqual([]);
  expect(image(running.app, 0)).toContain(">pushed stopped<");
}, 30_000);

it("has the predecessor perform an end that falls due while it still holds the kept data during a push, and the successor does not perform it again", async () => {
  const p = await focusProject();
  const running = await install(p);
  await shows(running.app, "first stopped");
  // The predecessor's run waits, then writes an end already past, which
  // makes the end due in it; it is let go while the push is under way.
  running.app.tap({ row: 0, column: 1 });
  const replaying = join(p.root, "replaying");
  const go = join(p.root, "go");
  // A build whose worker holds its first replay until the file at `go`
  // exists, after saying so at `replaying`: the hand-over is under way, and
  // the running build still holds the kept data until it commits. Only the
  // plugin's worker, whose home folder is the project's, does this.
  await writeFile(p.deckModule, `import { parentPort } from "node:worker_threads";
import { existsSync as holdingExists, writeFileSync as holdingWrite } from "node:fs";
if (parentPort !== null && process.env["HOME"] === ${JSON.stringify(p.home)}) {
  const post = parentPort.postMessage.bind(parentPort);
  parentPort.postMessage = (message) => {
    if (message?.type !== "replayed") { post(message); return; }
    holdingWrite(${JSON.stringify(replaying)}, "");
    const wait = setInterval(() => { if (holdingExists(${JSON.stringify(go)})) { clearInterval(wait); post(message); } }, 10);
  };
}
${deckSource("pushed", p.files)}`);
  const pushing = push(p);
  await until(() => { expect(existsSync(replaying)).toBe(true); });
  await writeFile(p.files.release, "");
  await until(async () => { expect(await ends(p)).toEqual(["first"]); });
  await until(async () => { expect(JSON.parse(await readFile(p.focusFile, "utf8"))).toEqual({ endsAt: "2020-01-01T00:00:00.000Z", ended: true }); });
  await writeFile(go, "");
  expect((await pushing).code).toBe(0);
  await shows(running.app, "pushed ended");
  await pause(500);
  expect(await ends(p)).toEqual(["first"]);
  expect(running.logs.filter((line) => line.includes("could not be kept"))).toEqual([]);
}, 45_000);

it("performs nothing in a candidate the shell refuses after detaching the running build, and the build that is then accepted performs the end once", async () => {
  const p = await focusProject();
  // The running build has no end due: its kept source has no due work.
  await writeFile(p.deckModule, deckSource("first", p.files).replace(/ {2}due: .*\n/, ""));
  await keptBefore(p, PAST_END);
  const running = await install(p);
  await shows(running.app, "first running");
  // A build that mounts, so the shell detaches the running build and replays
  // the new one, and then reports a failure in place of its replay. Only the
  // plugin's worker, whose home folder is the project's, does this.
  await writeFile(p.deckModule, `import { parentPort } from "node:worker_threads";
if (parentPort !== null && process.env["HOME"] === ${JSON.stringify(p.home)}) {
  const post = parentPort.postMessage.bind(parentPort);
  parentPort.postMessage = (message) => post(message?.type === "replayed" ? { type: "failed", reason: "refused at its replay" } : message);
}
${deckSource("refused", p.files)}`);
  const refused = await push(p);
  expect(refused.code).not.toBe(0);
  expect(refused.message).toMatch(/refused at its replay/);
  await shows(running.app, "first running");
  await pause(500);
  expect(await ends(p)).toEqual([]);
  await writeFile(p.deckModule, deckSource("accepted", p.files));
  expect((await push(p)).code).toBe(0);
  await shows(running.app, "accepted ended");
  await pause(500);
  await until(async () => { expect(await ends(p)).toEqual(["accepted"]); });
}, 45_000);

it("tries failed due work again at the next start only", async () => {
  const p = await focusProject();
  await keptBefore(p, PAST_END);
  await writeFile(p.files.failing, "");
  const first = await install(p);
  await until(() => { expect(first.logs).toContain("[warn] endFocus failed: the Shortcut failed"); });
  const failed = "[warn] focus: what was due at 2020-01-01T00:00:00.000Z was not performed: endFocus failed: the Shortcut failed";
  await until(() => { expect(first.logs.filter((line) => line === failed)).toEqual([failed]); });
  await until(async () => { expect(await ends(p)).toEqual(["first"]); });
  // Taken back, so still owed; but not tried again while the deck runs, even once it would work.
  await shows(first.app, "first running");
  await rm(p.files.failing);
  await pause(1_500);
  expect(await ends(p)).toEqual(["first"]);
  expect(first.logs.filter((line) => line === failed)).toEqual([failed]);
  await first.shell.stop();
  const second = await start(p, first.stageDir, first.deck);
  await shows(second.app, "first ended");
  await until(async () => { expect(await ends(p)).toEqual(["first", "first"]); });
  const late = "[warn] focus: what was due at 2020-01-01T00:00:00.000Z was performed late, at ";
  await until(() => { expect(second.logs.filter((line) => line.startsWith(late))).toHaveLength(1); });
  expect(second.logs.filter((line) => line === failed)).toEqual([]);
  await second.shell.stop();
  const third = await start(p, first.stageDir, first.deck);
  await shows(third.app, "first ended");
  await pause(500);
  expect(await ends(p)).toEqual(["first", "first"]);
}, 45_000);
