/**
 * Field take-back across plugin lifetimes, through the real shell and an
 * emulated app. A push preserves an open press's kept data; reinstalling
 * after a failure loads its restored fields from the plugin's JSON file.
 * Every worker and file belongs to a disposable home and project.
 */
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { emulateStreamDeckApp, profileLayout, type EmulatedStreamDeckApp } from "@liquideck/stream-deck-app";
import { afterEach, expect, it, vi } from "vitest";

import type { ProfileKey } from "../../src/live/live-folder.js";
import { pushDeck } from "../../src/live/push.js";
import { startShell } from "../../src/live/shell.js";
import { packDeck } from "../../src/pack/pack-deck.js";
import { useTemporaryHome } from "../temporary-home.js";
import { freezeRetirement } from "./retirement-clock.js";

useTemporaryHome();

/** Installed workspace dependencies are reused without fetching packages. */
const sample = fileURLToPath(new URL("../../../../examples/sample-deck", import.meta.url));
/** Stable profile identity keeps successive builds on the same data file. */
const PROFILE = "take-back";
/** Worker execution needs only system commands; all inputs are local files. */
const PATH = "/usr/bin:/bin:/usr/sbin:/sbin";
/** Shells stop before their project and home folders are removed. */
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => { vi.restoreAllMocks(); vi.useRealTimers(); for (const stop of cleanup.splice(0).reverse()) await stop(); });

/** Poll for an observable worker result without assuming its startup speed. */
async function until(assertion: () => void | Promise<void>): Promise<void> {
  await expect.poll(async () => { await assertion(); return true; }, { timeout: 15_000 }).toBe(true);
}

/**
 * A deck with independent end and annotation presses. End stays open until
 * the test creates its failure marker, another end aborts it, or the shell stops its build.
 * Build labels identify which worker produced an observed picture.
 */
function deckSource(label: string, failure: string): string {
  return `
import { existsSync } from "node:fs";
import { STREAM_DECK_PLUS_XL, action, at, defineActions, defineDeck, defineKeptSource, key, page } from "@liquideck/core";

/** Independent facts held by the deck across builds. */
const work = defineKeptSource({ name: "work", shape: { ended: "boolean", extra: "integer" }, initial: { ended: false, extra: 0 } });
const { end } = defineActions({ exclusive: true }, {
  end: action(async (_: undefined, { signal }) => {
    while (!existsSync(${JSON.stringify(failure)}) && !signal.aborted) await new Promise((resolve) => setTimeout(resolve, 10));
    if (signal.aborted) {
      // The notice runs after rejection handlers, so a test observes
      // the processed abort while this worker is still alive.
      setTimeout(() => console.info("END_ABORT_PROCESSED"), 0);
      throw signal.reason;
    }
    throw new Error("ending failed");
  }, { expect: () => work.patch((data) => ({ ...data, ended: true })) }),
});
const { annotate } = defineActions({ annotate: action(() => undefined, { expect: () => work.patch((data) => ({ ...data, extra: 7 })) }) });
const status = key({
  read: (view) => view.data(work),
  show: ({ value }) => ({ type: "text", x: 72, y: 72, children: [${JSON.stringify(label)} + " " + String(value?.ended) + " " + String(value?.extra)] }),
  tap: end(),
});
const annotation = key({ show: () => ({ type: "text", x: 72, y: 72, children: ["annotate"] }), tap: annotate() });
export default defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("Home", [at(0, 0, status), at(0, 1, annotation)])] });
`;
}

/** One disposable project, home and kept-data path for successive installations. */
async function project() {
  const root = await mkdtemp(join(tmpdir(), "take-back-lifecycle-"));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  await symlink(join(sample, "node_modules"), join(root, "node_modules"), "dir");
  await writeFile(join(root, "package.json"), JSON.stringify({ name: PROFILE, type: "module" }));
  await mkdir(join(root, "src"));
  const home = join(root, "home");
  await mkdir(home);
  return {
    deckModule: join(root, "src/deck.ts"), outDir: join(root, "dist"), home,
    failure: join(root, "fail-end"), dataFile: join(home, ".local/state/liquideck-kept", PROFILE, "work.json"),
  };
}

/** Pack and install a build on an emulated app with the project's private home. */
async function install(p: Awaited<ReturnType<typeof project>>, label: string) {
  await writeFile(p.deckModule, deckSource(label, p.failure));
  const packed = await packDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: PROFILE });
  const options = JSON.parse(await readFile(join(packed.stageDir, "bin/live.json"), "utf8")) as { folder: string; profileKey: ProfileKey };
  const app = emulateStreamDeckApp({ profile: profileLayout(packed.deck), collapseInstallWait: true });
  const logs: string[] = [];
  const shell = await startShell(app, { ...options, env: { HOME: p.home, PATH }, log: (line) => { logs.push(line); } });
  cleanup.push(() => shell.stop());
  app.install();
  return { app, shell, logs };
}

/** Wait for the status key's actual SVG label from the current worker. */
async function shows(app: EmulatedStreamDeckApp, label: string): Promise<void> {
  await until(() => {
    const image = app.imageAt(app.slotAt({ kind: "key", row: 0, column: 0 })) ?? "";
    const svg = Buffer.from(image.split(",")[1] ?? "", "base64").toString("utf8");
    expect(svg).toContain(`>${label}<`);
  });
}

/** Wait until the plugin's real kept file contains exactly the expected data. */
async function saved(path: string, value: { readonly ended: boolean; readonly extra: number }): Promise<void> {
  await until(async () => {
    const data: unknown = JSON.parse(await readFile(path, "utf8"));
    expect(data).toEqual(value);
  });
}

it("loads restored fields from the plugin file after stopping and reinstalling a fresh pack", async () => {
  const p = await project();
  const first = await install(p, "first");
  await shows(first.app, "first false 0");
  first.app.tap({ row: 0, column: 0 });
  first.app.tap({ row: 0, column: 1 });
  await shows(first.app, "first true 7");
  await saved(p.dataFile, { ended: true, extra: 7 });
  await writeFile(p.failure, "");
  await shows(first.app, "first false 7");
  await saved(p.dataFile, { ended: false, extra: 7 });
  expect(first.logs).toContain("[warn] end failed: ending failed");
  await first.shell.stop();
  await rm(p.outDir, { recursive: true, force: true });
  const reinstalled = await install(p, "reinstalled");
  await shows(reinstalled.app, "reinstalled false 7");
  await saved(p.dataFile, { ended: false, extra: 7 });
}, 30_000);

it("hands the open end and successful annotation to the successor without taking end back at push", async () => {
  const p = await project();
  const running = await install(p, "first");
  await shows(running.app, "first false 0");
  running.app.tap({ row: 0, column: 0 });
  running.app.tap({ row: 0, column: 1 });
  await shows(running.app, "first true 7");
  await saved(p.dataFile, { ended: true, extra: 7 });
  await writeFile(p.deckModule, deckSource("pushed", p.failure));
  const pushed = await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: PROFILE, timeoutMs: 10_000 });
  expect(pushed.code).toBe(0);
  await shows(running.app, "pushed true 7");
  await saved(p.dataFile, { ended: true, extra: 7 });
}, 30_000);

it("runs the superseded end’s abort branch without undoing the replacement or logging failure", async () => {
  const p = await project();
  const running = await install(p, "live");
  await shows(running.app, "live false 0");
  running.app.tap({ row: 0, column: 0 });
  running.app.tap({ row: 0, column: 1 });
  await shows(running.app, "live true 7");
  running.app.tap({ row: 0, column: 0 });
  await until(() => { expect(running.logs.some((line) => line.endsWith("END_ABORT_PROCESSED"))).toBe(true); });
  await shows(running.app, "live true 7");
  await saved(p.dataFile, { ended: true, extra: 7 });
  expect(running.logs.filter((line) => line.includes("end failed"))).toEqual([]);
}, 30_000);


it("drains a failed accepted press's field take-back during push before the successor reads", async () => {
  const p = await project();
  const running = await install(p, "first");
  await shows(running.app, "first false 0");
  running.app.tap({ row: 0, column: 0 });
  running.app.tap({ row: 0, column: 1 });
  await saved(p.dataFile, { ended: true, extra: 7 });
  await writeFile(p.deckModule, deckSource("pushed", p.failure));
  freezeRetirement();
  expect((await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: PROFILE, timeoutMs: 10_000 })).code).toBe(0);
  // A successful status commits the successor while the predecessor still owns the files.
  await writeFile(p.failure, "");
  await shows(running.app, "pushed false 7");
  await saved(p.dataFile, { ended: false, extra: 7 });
  expect(running.logs).toContain("[warn] end failed: ending failed");
  expect(running.logs.filter(line => line.includes("could not be kept"))).toEqual([]);
}, 30_000);
