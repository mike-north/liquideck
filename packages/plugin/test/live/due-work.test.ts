/**
 * A future kept timer reaches its end through the plugin shell and an
 * emulated app. The action records a real file in the disposable project;
 * observing its rendered ending alone does not prove the action ran.
 */
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { emulateStreamDeckApp, profileLayout, type EmulatedStreamDeckApp } from "@liquideck/stream-deck-app";
import { afterEach, expect, it } from "vitest";

import { packDeck } from "../../src/pack/pack-deck.js";
import type { ProfileKey } from "../../src/live/live-folder.js";
import { startShell } from "../../src/live/shell.js";
import { useTemporaryHome } from "../temporary-home.js";

// Workers, plugin processes and children started here never see the home folder of whoever runs the tests.
useTemporaryHome();

const sample = new URL("../../../../examples/sample-deck", import.meta.url).pathname;
const PATH = "/usr/bin:/bin:/usr/sbin:/sbin";
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const stop of cleanup.splice(0).reverse()) await stop(); });


/** Poll an observable outcome without assuming worker startup speed. */
async function until(assertion: () => void | Promise<void>): Promise<void> {
  await expect.poll(async () => { await assertion(); return true; }, { timeout: 15_000 }).toBe(true);
}

/** A bounded pause makes the no-repeat assertion observe time after the end. */
const pause = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

/** The test releases the future deadline only after observing the running picture. */
function deckSource(label: string, files: { readonly ends: string; readonly release: string }): string {
  return `
import { appendFileSync, existsSync } from "node:fs";
import { STREAM_DECK_PLUS_XL, action, at, defineActions, defineDeck, defineKeptSource, key, page, type DueWork } from "@liquideck/core";
const focus = defineKeptSource({
  name: "focus", shape: { started: "boolean", "endsAt?": "date", "ended?": "boolean" }, initial: { started: false, endsAt: undefined, ended: undefined },
  due: ({ endsAt, ended }): DueWork | undefined => endsAt === undefined || ended === true ? undefined : { at: endsAt, perform: () => endFocus() },
});
const { startFocus, endFocus } = defineActions({
  startFocus: action(async (_: undefined, { write, signal }) => {
    while (!existsSync(${JSON.stringify(files.release)})) {
      if (signal.aborted) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await write(focus, () => ({ started: true, endsAt: new Date(Date.now() + 1_000), ended: undefined }));
  }, { expect: () => focus.patch(() => ({ started: true, endsAt: undefined, ended: undefined })) }),
  endFocus: action(() => { appendFileSync(${JSON.stringify(files.ends)}, ${JSON.stringify(`${label}\n`)}); }, { expect: () => focus.patch((timer) => ({ ...timer, ended: true })) }),
});
const timer = key({
  read: (view) => ({ timer: view.data(focus).value }),
  show: ({ timer }) => ({ type: "text", x: 72, y: 72, children: [${JSON.stringify(label)} + " " + (timer === undefined ? "loading" : timer.ended === true ? "ended" : timer.started ? "running" : "stopped")] }),
  tap: startFocus(),
});
export default defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("Home", [at(0, 0, timer)])] });
`;
}

/** The packed test project has its own dependencies link and isolated home. */
async function focusProject() {
  const root = await mkdtemp(join(tmpdir(), "due-project-"));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  await symlink(join(sample, "node_modules"), join(root, "node_modules"), "dir");
  await writeFile(join(root, "package.json"), JSON.stringify({ name: "due-deck", type: "module" }));
  await mkdir(join(root, "src"), { recursive: true });
  const files = { ends: join(root, "ends"), release: join(root, "release") };
  const deckModule = join(root, "src/deck.ts");
  const home = join(root, "home");
  await mkdir(home);
  return { root, deckModule, files, home, outDir: join(root, "dist") };
}

type Project = Awaited<ReturnType<typeof focusProject>>;

/** Install into an emulated app and wait until the timer's first picture arrives. */
async function install(p: Project) {
  const packed = await packDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "due-deck" });
  const options = JSON.parse(await readFile(join(packed.stageDir, "bin/live.json"), "utf8")) as { folder: string; profileKey: ProfileKey };
  const app = emulateStreamDeckApp({ profile: profileLayout(packed.deck), collapseInstallWait: true });
  const shell = await startShell(app, { ...options, env: { HOME: p.home, PATH }, log: () => undefined });
  cleanup.push(() => shell.stop());
  app.install();
  return { app, shell };
}

/** Wait for the timer's rendered label, independently of its action's file record. */
async function shows(app: EmulatedStreamDeckApp, text: string): Promise<void> {
  await until(() => {
    const svg = Buffer.from((app.imageAt(app.slotAt({ kind: "key", row: 0, column: 0 })) ?? "").split(",")[1] ?? "", "base64").toString("utf8");
    expect(svg).toContain(`>${text}<`);
  });
}

/** Every completed end action, in append order. */
async function ends(p: Project): Promise<string[]> {
  return existsSync(p.files.ends) ? (await readFile(p.files.ends, "utf8")).split("\n").filter((line) => line !== "") : [];
}

it("performs an end that falls due while the plugin runs, on time", async () => {
  const p = await focusProject();
  await writeFile(p.deckModule, deckSource("first", p.files));
  const running = await install(p);
  await shows(running.app, "first stopped");
  running.app.tap({ row: 0, column: 0 });
  await shows(running.app, "first running");
  expect(await ends(p)).toEqual([]);
  await writeFile(p.files.release, "release the future end");
  await until(async () => { expect(await ends(p)).toEqual(["first"]); });
  await shows(running.app, "first ended");
  await pause(500);
  await running.shell.stop();
  // Check after observation and process shutdown: a later duplicate
  // cannot pass merely because the first record briefly matched.
  expect(await ends(p)).toEqual(["first"]);
}, 30_000);
