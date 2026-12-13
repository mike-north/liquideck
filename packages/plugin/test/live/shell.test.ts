/** Ticket 1 acceptance against an installed emulated profile; expectations come from the design, not recordings. */
import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { profileLayout, emulateStreamDeckApp, type EmulatedStreamDeckApp } from "@liquideck/stream-deck-app";
import { afterEach, expect, it, vi } from "vitest";

import { packDeck } from "../../src/pack/pack-deck.js";
import { buildDeck } from "../../src/live/build-deck.js";
import { PROTOCOL, readCurrent, readJson, readStatus, writeCurrent, writeJson, type ProfileKey, type PushResponse } from "../../src/live/live-folder.js";
import { startShell, type ShellOptions } from "../../src/live/shell.js";
import { pushDeck } from "../../src/live/push.js";
import { ownDeadlines } from "./owned-deadlines.js";
import { storeSecret } from "../store-secret.js";
import { useTemporaryHome } from "../temporary-home.js";

// Workers, plugin processes and children started here never see the home folder of whoever runs the tests.
useTemporaryHome();

/** Suppress notifications for one live folder to exercise explicit rescans. */
const watchGate = vi.hoisted<{ folder?: string; suppressed: number }>(() => ({ suppressed: 0 }));
vi.mock("node:fs", async importOriginal => {
  const actual = await importOriginal<typeof import("node:fs")>();
  const { EventEmitter } = await import("node:events");
  return {
    ...actual,
    watch(...args: Parameters<typeof actual.watch>) {
      if (args[0] === watchGate.folder) {
        watchGate.suppressed += 1;
        // The shell only subscribes to errors and closes this watcher.
        return Object.assign(new EventEmitter(), { close: () => undefined }) as ReturnType<typeof actual.watch>;
      }
      return actual.watch(...args);
    },
  };
});

const sample = fileURLToPath(new URL("../../../../examples/sample-deck", import.meta.url));
const cli = fileURLToPath(new URL("../../dist/cli.js", import.meta.url));
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => { delete watchGate.folder; watchGate.suppressed = 0; for (const stop of cleanup.splice(0).reverse()) await stop(); });

/** The terminal prefixes each diagnostic line to distinguish it from recovery commands. */
function printedDiagnostic(diagnostic: string): string {
  return diagnostic.split("\n").map(line => "  | " + line).join("\n");
}

/** Poll for an observable outcome, bounded without assuming worker startup speed. */
async function until(assertion: () => void | Promise<void>): Promise<void> {
  await expect.poll(async () => { await assertion(); return true; }, { timeout: 15_000 }).toBe(true);
}

/** A disposable sample project with its installed dependencies available from any temporary root. */
async function project(beforeShell?: (path: string) => Promise<void>, setup: {
  readonly prepare?: (root: string) => Promise<void>;
  readonly log?: (line: string) => void;
  /** Overrides for the shell's own options, such as the injected tool directories. */
  readonly shell?: Partial<ShellOptions>;
  /** A deck whose data arrives during startup redraws beyond the initial 42 images. */
  readonly liveData?: boolean;
} = {}) {
  const root = await mkdtemp(join(tmpdir(), "live-project-"));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  await cp(join(sample, "src"), join(root, "src"), { recursive: true });
  // The sample now animates two controls. Keep this copy still so the design's
  // exactly-one-redraw assertion measures the swap rather than later clock frames.
  const attention = join(root, "src/keys/attention.tsx");
  await writeFile(attention, (await readFile(attention, "utf8")).replace('<Breathe period={BREATH_MS}>', '<g>').replace('</Breathe>', '</g>'));
  const rings = join(root, "src/keys/rings.tsx");
  await writeFile(rings, (await readFile(rings, "utf8")).replace('breathe={count ? breathe : undefined}', 'breathe={undefined}'));
  // The copy is a user project with installed dependencies, even when the host
  // puts temporary directories outside the repository. Cleanup unlinks this
  // directory entry and never follows it into the sample's dependencies.
  await symlink(join(sample, "node_modules"), join(root, "node_modules"), "dir");
  await writeFile(join(root, "package.json"), JSON.stringify({ name: "sample-deck", type: "module" }));
  const deckModule = join(root, "src/deck.ts");
  const outDir = join(root, "dist");
  const home = join(root, "home");
  await mkdir(home);
  await setup.prepare?.(root);
  const packed = await packDeck({ deckModule, outDir, profileName: "sample-deck" });
  const options = JSON.parse(await readFile(join(packed.stageDir, "bin/live.json"), "utf8")) as { folder: string; profileKey: ProfileKey };
  const initialId = await readCurrent(options.folder);
  if (initialId !== undefined) await beforeShell?.(join(options.folder, initialId, "worker.js"));
  const app = emulateStreamDeckApp({ profile: profileLayout(packed.deck), collapseInstallWait: true });
  const shell = await startShell(app, { ...options, env: { HOME: home, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" }, log: setup.log ?? (() => undefined), ...setup.shell });
  cleanup.push(() => shell.stop());
  app.install();
  await until(() => { if (setup.liveData === true) expect(app.imageCommands.length).toBeGreaterThanOrEqual(42); else expect(app.imageCommands.length).toBe(42); });
  const oldId = await readCurrent(options.folder);
  return { root, deckModule, outDir, home, packed, options, app, oldId, shell };
}

/** Decode the SVG the seam sends, so assertions name the label a user sees. */
function image(app: EmulatedStreamDeckApp, slot: string): string {
  return Buffer.from((app.imageAt(slot) ?? "").split(",")[1] ?? "", "base64").toString("utf8");
}

it("protects a never-read secret in the worker's deck log", async () => {
  const token = 'fixture-worker-"token';
  const lines: string[] = [];
  await project(undefined, {
    log: line => { lines.push(line); },
    liveData: true,
    prepare: async root => {
      await storeSecret(join(root, "home"), "workerToken", token);
      await writeFile(join(root, "src/deck.ts"), `
import { STREAM_DECK_PLUS_XL, action, at, defineActions, defineDeck, defineFeed, key, page } from "@liquideck/core";
const { use } = defineActions({ secrets: ["workerToken"] }, { use: action(() => undefined) });
const feed = defineFeed({ name: "feed", keep: 1, shape: { n: "integer" }, connect: ({ emit }) => { emit({ n: ${JSON.stringify(token)} }); return new Promise(() => undefined); } });
export default defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [at(0, 0, key({ read: view => view.data(feed), show: () => null, tap: use() }))])] });
`);
    },
  });
  await until(() => { expect(lines.join("\n")).toContain("dropped"); });
  expect(lines.join("\n")).toContain("[secret workerToken]");
  expect(lines.join("\n")).not.toContain(token);
  expect(lines.join("\n")).not.toContain(JSON.stringify(token).slice(1, -1));
}, 30_000);

it("keeps a world-read secret out of the log when a wrapper rebuilds the request with its own signal", async () => {
  const token = "fixture-worker-world-read";
  const lines: string[] = [];
  await project(async worker => {
    const source = await readFile(worker, "utf8");
    const storeBinding = "const secrets = userSecrets;";
    const worldBinding = "world: liveWorld({ secrets, kept: files.storage }),";
    expect(source).toContain(storeBinding);
    expect(source).toContain(worldBinding);
    const controlledStore = `${storeBinding}\nconst originalRead = secrets.read.bind(secrets); let reads = 0; secrets.read = name => name === "workerWorldToken" && ++reads > 1 ? new Promise(() => {}) : originalRead(name);`;
    const wrappedWorld = "world: ((inner) => ({ ...inner, connect: (source, connection) => inner.connect(source, { emit: connection.emit, signal: new AbortController().signal }) }))(liveWorld({ secrets, kept: files.storage })),";
    await writeFile(worker, source.replace(storeBinding, controlledStore).replace(worldBinding, wrappedWorld));

    const folder = dirname(worker);
    const chunks = (await readdir(folder)).filter(name => name.startsWith("chunk-") && name.endsWith(".js"));
    const timerLine = "const timer = setTimeout(release, LOG_SECRET_READ_DEADLINE_MS);";
    let replaced = false;
    for (const name of chunks) {
      const file = join(folder, name);
      const chunk = await readFile(file, "utf8");
      if (!chunk.includes(timerLine)) continue;
      const clearLine = "clearTimeout(timer);\n      releaseSink();";
      expect(chunk).toContain(clearLine);
      const clock = "globalThis.__testLogClock = { tasks: new Set(), set(fn) { const task = { fn }; this.tasks.add(task); return task; }, clear(task) { this.tasks.delete(task); }, advance() { for (const task of [...this.tasks]) { this.tasks.delete(task); task.fn(); } } };\n";
      await writeFile(file, clock + chunk.replace(timerLine, "const timer = globalThis.__testLogClock.set(release);").replace(clearLine, "globalThis.__testLogClock.clear(timer);\n      releaseSink();"));
      replaced = true;
    }
    expect(replaced).toBe(true);
  }, {
    log: line => { lines.push(line); },
    liveData: true,
    prepare: async root => {
      await storeSecret(join(root, "home"), "workerWorldToken", token);
      await writeFile(join(root, "src/deck.ts"), `
import { STREAM_DECK_PLUS_XL, at, defineDeck, defineFeed, key, page } from "@liquideck/core";
const feed = defineFeed({ name: "feed", keep: 1, shape: { n: "integer" }, secrets: ["workerWorldToken"], connect: ({ secrets, emit }) => { emit({ n: secrets.workerWorldToken }); globalThis.__testLogClock.advance(); return new Promise(() => undefined); } });
export default defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [at(0, 0, key({ read: view => view.data(feed), show: () => null }))])] });
`);
    },
  });
  await until(() => { expect(lines.join("\n")).toContain("dropped"); });
  expect(lines.join("\n")).not.toContain(token);
}, 30_000);

it("pushes a changed sample label without an install, restart, page request or slot replacement", async () => {
  const p = await project();
  const slot = p.app.slotAt({ kind: "key", row: 0, column: 0 });
  const cache = p.app.installedProfile;
  const before = p.app.imageCommands.length;
  const counter = join(p.root, "src/keys/counter.tsx");
  await writeFile(counter, (await readFile(counter, "utf8")).replace("String(taps)", '"Updated"'));
  const result = await command([cli, "push", p.deckModule, "--out", p.outDir], p.root);
  expect(result.stderr).toBe("");
  expect(result.code).toBe(0);
  expect(image(p.app, slot)).toContain("Updated");
  expect(p.app.imageCommands.length - before).toBe(42);
  expect(p.app.slotAt({ kind: "key", row: 0, column: 0 })).toBe(slot);
  expect(p.app.shownPage()).toBe(0);
  expect(p.app.pluginOperations).toEqual(["install"]);
  expect(p.app.installedProfile).toEqual(cache);
  expect(p.app.pageRequests).toEqual([]);
  const count = p.app.imageCommands.length;
  expect((await command([cli, "push", p.deckModule, "--out", p.outDir], p.root)).code).toBe(0);
  expect(p.app.imageCommands).toHaveLength(count);
}, 30_000);

it("refuses an added page on both sides, prints the reinstall command and leaves current and every image alone", async () => {
  const p = await project();
  const before = [...p.app.imageCommands];
  await writeFile(p.deckModule, (await readFile(p.deckModule, "utf8")).replace("pages: [home]", 'pages: [home, page("tasks", [])]'));
  const printed = await command([cli, "push", p.deckModule, "--out", p.outDir], p.root);
  expect(printed.code).toBe(1);
  expect(printed.stderr).toContain("adds profile pages");
  expect(printed.stderr).toMatch(/Preferences.*Plugins.*uninstall LiquiDeck.*install fresh/);
  expect(printed.stderr).toContain(`open '${p.packed.pluginFile}'`);
  expect(printed.stderr.split("install fresh.")).toHaveLength(2);
  expect(printed.stderr.split(`open '${p.packed.pluginFile}'`)).toHaveLength(2);
  expect(printed.stderr).not.toContain(pushClosingStep);
  expect(await readCurrent(p.options.folder)).toBe(p.oldId);
  expect(p.app.imageCommands).toEqual(before);
  expect(p.app.alerts.map((alert) => alert.slot).sort()).toEqual(before.filter((command) => command.kind === "key").map((command) => command.slot).sort());
  expect(p.app.pluginOperations).toEqual(["install"]);
  expect(p.app.pageRequests).toEqual([]);
}, 30_000);

/** All ordinary refusals end with the same next step, after any diagnostic. */
const pushClosingStep = "Check the LiquiDeck plugin log, fix the cause, then push again.";
/** Deleting the hash folder lets publication recreate a missing generated file. */
const generatedFileAdvice = "If the error names a missing generated file under live/, delete that build's folder so push can write it again.";

it.each([
  ['throw new Error("  broken in installed worker\\t  after reinstall  ");', "  broken in installed worker\t  after reinstall  "],
  ['{ const dependency = "missing-runtime-dependency"; await import(dependency); }', "missing-runtime-dependency"],
] as const)("prints the installed worker diagnostic unchanged for %s and verifies the previous deck remains usable", async (failure, reason) => {
  const p = await project();
  const slot = p.app.slotAt({ kind: "key", row: 0, column: 0 });
  p.app.tap({ row: 0, column: 0 });
  await until(() => { expect(image(p.app, slot)).toContain(">1<"); });

  const source = await readFile(p.deckModule, "utf8");
  // Description never sees the installed worker's HOME, so only the installed
  // worker sees the authored throw or attempts the runtime package import.
  await writeFile(p.deckModule, `if (process.env.HOME === ${JSON.stringify(p.home)}) ${failure}\n${source}`);
  const result = await command([cli, "push", p.deckModule, "--out", p.outDir], p.root);
  expect(result.code).toBe(1);
  const response = await readJson<PushResponse>(join(p.options.folder, "response.json"));
  expect(response?.reason).toContain(reason);
  if (failure.startsWith("throw")) expect(response?.reason).toBe(reason);
  expect(result.stderr).toBe(`${printedDiagnostic(response?.reason ?? "")}\n${generatedFileAdvice}\n${pushClosingStep}\n`);
  expect(result.stderr).not.toMatch(/uninstall|^\s*open /im);
  expect(await readCurrent(p.options.folder)).toBe(p.oldId);
  expect(image(p.app, slot)).toContain(">1<");
  p.app.tap({ row: 0, column: 0 });
  await until(() => { expect(image(p.app, slot)).toContain(">2<"); });
}, 30_000);

it("quotes an authored deck error containing both earlier install sentences", async () => {
  const p = await project();
  const reason = "The installed slot has no valid physical page index or matching profile layout; the deck needs a reinstall. "
    + "In Stream Deck Preferences → Plugins, uninstall LiquiDeck (removes its profiles), then install fresh.";
  const source = await readFile(p.deckModule, "utf8");
  // The authored error runs only in the worker launched by the installed shell.
  await writeFile(p.deckModule, `if (process.env.HOME === ${JSON.stringify(p.home)}) throw new Error(${JSON.stringify(reason)});\n${source}`);
  const result = await command([cli, "push", p.deckModule, "--out", p.outDir], p.root);
  expect(await readJson<PushResponse>(join(p.options.folder, "response.json"))).toMatchObject({
    protocol: 13, state: "refused", reason, installAdvice: "none",
  });
  expect(result).toEqual({ code: 1, stdout: "", stderr: `${printedDiagnostic(reason)}\n${generatedFileAdvice}\n${pushClosingStep}\n` });
  expect(await readCurrent(p.options.folder)).toBe(p.oldId);
}, 30_000);

it("prints the worker refusal and the archive write failure together", async () => {
  const p = await project(undefined, { prepare: root => writeFile(join(root, "src/deck.ts"), routeDeck(["Home"])) });
  const reason = "  installed worker refused before packaging\t ";
  await writeFile(p.deckModule, `if (process.env.HOME === ${JSON.stringify(p.home)}) throw new Error(${JSON.stringify(reason)});\n${routeDeck(["Updated"])}`);
  await rm(p.packed.pluginFile);
  await mkdir(p.packed.pluginFile);
  const printed = await command([cli, "push", p.deckModule, "--out", p.outDir], p.root);
  expect(await readJson(join(p.options.folder, "response.json"))).toMatchObject({ state: "refused", reason });
  expect(printed.code, printed.stderr).toBe(1);
  expect(printed.stderr.startsWith(`${printedDiagnostic(reason)}\n`), printed.stderr).toBe(true);
  expect(printed.stderr).toContain("EISDIR");
  expect(printed.stderr).toContain(p.packed.pluginFile);
  expect(printed.stderr).not.toMatch(/uninstall|^\s*open /im);
}, 30_000);

it("prints the installed worker diagnostic before repair advice when metadata disappears during load", async () => {
  const p = await project();
  const reason = "  installed worker refused: independent diagnostic\t ";
  const source = await readFile(p.deckModule, "utf8");
  // The shell validates the file before launching the worker. Remove it only
  // from the installed worker so the CLI's later observation is a separate failure.
  await writeFile(p.deckModule, `
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
if (process.env.HOME === ${JSON.stringify(p.home)}) {
  const folder = ${JSON.stringify(p.options.folder)};
  const { id } = JSON.parse(readFileSync(join(folder, "request.json"), "utf8"));
  rmSync(join(folder, id, "build.json"));
  throw new Error(${JSON.stringify(reason)});
}
${source}`);
  const result = await command([cli, "push", p.deckModule, "--out", p.outDir], p.root);
  const response = await readJson<PushResponse>(join(p.options.folder, "response.json"));
  expect(response).toMatchObject({ state: "refused", reason });
  expect(result).toEqual({
    code: 1,
    stdout: "",
    stderr: `${printedDiagnostic(reason + "\nThe deck build is missing build.json. Restore the complete build.")}\n${generatedFileAdvice}\n${pushClosingStep}\n`,
  });
  expect(await readCurrent(p.options.folder)).toBe(p.oldId);
}, 30_000);

it.each([
  { failure: "an empty error message", code: 'throw new Error("");', reason: "" },
  { failure: "a whitespace diagnostic", code: 'throw new Error(" \\t \\n");', reason: " \t \n" },
  { failure: "a rejection without a value", code: "await Promise.reject();", reason: "" },
  { failure: "a worker exit before mount", code: "process.exit(0);", reason: "The deck worker exited 0." },
  { failure: "a mount timeout", code: "await new Promise(() => {});", reason: "The deck worker did not answer mounted." },
])("finishes a refusal after $failure with a single closing step", async ({ code, reason }) => {
  const p = await project();
  const source = await readFile(p.deckModule, "utf8");
  // The authoring CLI can describe each candidate. Only its installed worker fails.
  await writeFile(p.deckModule, `if (process.env.HOME === ${JSON.stringify(p.home)}) ${code}\n${source}`);
  const result = await command([cli, "push", p.deckModule, "--out", p.outDir, "--timeout", "18"], p.root);
  expect(result.code).toBe(1);
  const response = await readJson<PushResponse>(join(p.options.folder, "response.json"));
  // The diagnostic belongs to the shell response. Recovery is printed by the CLI.
  const diagnostic = reason === "" ? "The shell refused this build." : `${printedDiagnostic(reason)}\n${generatedFileAdvice}`;
  expect({ stderr: result.stderr, reason: response?.reason, state: response?.state }).toEqual({
    stderr: `${diagnostic}\n${pushClosingStep}\n`, reason, state: "refused",
  });
  expect(await readCurrent(p.options.folder)).toBe(p.oldId);
}, 30_000);

it.each(["deck.js", "runtime chunk", "worker.js"] as const)("rewrites a build after its folder is deleted and push is retried for missing %s", async kind => {
  const p = await project(undefined, { prepare: root => writeFile(join(root, "src/deck.ts"), routeDeck(["Home"])) });
  const slot = p.app.slotAt({ kind: "key", row: 0, column: 0 });
  const before = image(p.app, slot);
  const updated = routeDeck(["Updated"]);
  if (kind === "runtime chunk") {
    await writeFile(join(dirname(p.deckModule), "runtime.mjs"), 'export const pageName = "Updated";');
    await writeFile(p.deckModule, `const { pageName } = await import("./runtime.mjs");\n${updated.replace('["Updated"]', '[pageName]')}`);
  } else {
    await writeFile(p.deckModule, updated);
  }

  // Pack and push must use the same CLI and working directory to address the
  // same immutable build. Retain the rest of the published build on purpose.
  const candidateOut = join(p.root, "candidate");
  const packed = await command([cli, "pack", p.deckModule, "--out", candidateOut], p.root);
  expect(packed.code).toBe(0);
  const candidateId = await readCurrent(join(candidateOut, "live"));
  if (candidateId === undefined) throw new Error("Pack must select its build.");
  const candidate = join(p.options.folder, candidateId);
  await cp(join(candidateOut, "live", candidateId), candidate, { recursive: true });
  const name = kind === "runtime chunk" ? (await readdir(candidate)).find(file => /^runtime-.+\.js$/.test(file)) : kind;
  if (name === undefined) throw new Error("The split build must include its generated runtime chunk.");
  const entry = join(candidate, name);
  const bytes = await readFile(entry);
  await rm(entry);

  const push = [cli, "push", p.deckModule, "--out", p.outDir];
  const refused = await command(push, p.root);
  expect(refused.code).toBe(1);
  expect(refused.stderr).toContain('Delete "' + candidate + '" and push again.');
  expect(refused.stderr).not.toMatch(/reinstall|uninstall|^\s*open /im);
  expect(await readJson(join(p.options.folder, "response.json"))).toBeUndefined();
  expect(await readCurrent(p.options.folder)).toBe(p.oldId);
  expect(image(p.app, slot)).toBe(before);

  // A surviving partial hash directory is reused. Removing the whole folder
  // lets publication recreate that same hash from the author's unchanged input.
  await rm(candidate, { recursive: true });
  const repaired = await command(push, p.root);
  expect(repaired.code, repaired.stderr).toBe(0);
  expect(await readCurrent(p.options.folder)).toBe(candidateId);
  expect(await readFile(entry)).toEqual(bytes);
  expect(image(p.app, slot)).toContain("Updated:0");
}, 30_000);

it("points authors reading push usage to the advice printed on refusal", async () => {
  const root = await mkdtemp(join(tmpdir(), "push-usage-"));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const result = await command([cli, "push"], root);
  expect(result.code).toBe(2);
  expect(result.stderr).toMatch(/1 refused \(follow the printed advice\)/i);
});

it.each([
  ["profile key", undefined, { pageCount: 2 }, /page/],
  ["protocol", undefined, undefined, /protocol/],
  ["throwing module", 'throw new Error("broken module");', undefined, /broken module/],
  ["non-deck export", 'export default {};', undefined, /default-export a deck/],
  ["mount refusal", 'import { defineDeck, STREAM_DECK_PLUS_XL, page } from "@liquideck/core"; export default defineDeck({device: STREAM_DECK_PLUS_XL, pages:[page("Home", []), page("Home", [])]});', undefined, /Two pages are named/],
] as const)("the shell refuses %s without replacing the old deck", async (kind, code, keyChange, reason) => {
  const p = await project();
  const before = [...p.app.imageCommands];
  const candidate = await buildDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "sample-deck" });
  const id = "f".repeat(64);
  await cp(join(candidate.folder, candidate.id), join(candidate.folder, id), { recursive: true });
  if (code !== undefined) {
    // Rebuild the deck entry against the same core as the worker, retaining the identity boundary.
    const { build } = await import("esbuild");
    if (kind === "mount refusal") {
      await writeFile(join(p.root, "bad.ts"), code);
      const bad = await buildDeck({ deckModule: join(p.root, "bad.ts"), outDir: p.outDir, profileName: "sample-deck" });
      await cp(join(bad.folder, bad.id), join(candidate.folder, id), { recursive: true, force: true });
    } else {
      await build({ stdin: { contents: code, resolveDir: p.root }, outfile: join(candidate.folder, id, "deck.js"), format: "esm", platform: "node" });
    }
  }
  await writeJson(join(candidate.folder, id, "build.json"), { protocol: kind === "protocol" ? 99 : PROTOCOL, profileKey: { ...p.options.profileKey, ...keyChange } });
  await writeCurrent(candidate.folder, id);
  await until(async () => { expect((await readStatus(candidate.folder))?.id).toBe(id); expect((await readStatus(candidate.folder))?.state).toBe("refused"); });
  expect((await readStatus(candidate.folder))?.reason).toMatch(reason);
  expect(await readCurrent(candidate.folder)).toBe(p.oldId);
  expect(p.app.imageCommands).toEqual(before);
  expect(p.app.alerts).toHaveLength(36);
  // The previous worker still answers input after every refusal.
  const slot = p.app.slotAt({ kind: "key", row: 0, column: 0 });
  p.app.tap({ row: 0, column: 0 });
  await until(() => { expect(image(p.app, slot)).toContain(">1<"); });
}, 30_000);

it("terminates a leaked timer during owned retirement before processing the next push", async () => {
  const p = await project();
  const sentinel = join(p.root, "ticks");
  const original = await readFile(p.deckModule, "utf8");
  await writeFile(p.deckModule, `import { appendFileSync } from "node:fs"; setInterval(() => appendFileSync(${JSON.stringify(sentinel)}, "x"), 10);\n${original}`);
  expect((await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "sample-deck", timeoutMs: 10_000 })).code).toBe(0);
  await until(async () => { expect((await readFile(sentinel, "utf8")).length).toBeGreaterThan(2); });
  await writeFile(p.deckModule, original);
  expect((await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "sample-deck", timeoutMs: 10_000 })).code).toBe(0);
  // The acknowledgement commits before retirement finishes. A subsequent
  // unchanged push crosses the serialized retirement barrier without replacing
  // the accepted worker or redrawing its slots.
  const accepted = await readCurrent(p.options.folder);
  const images = p.app.imageCommands.length;
  expect((await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "sample-deck", timeoutMs: 10_000 })).code).toBe(0);
  expect(await readCurrent(p.options.folder)).toBe(accepted);
  expect(p.app.imageCommands).toHaveLength(images);
  const stopped = await readFile(sentinel, "utf8");
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(await readFile(sentinel, "utf8")).toBe(stopped);
}, 30_000);

it("push as a subprocess exits 2 when no shell answers, including a stale running status", async () => {
  const root = await mkdtemp(join(tmpdir(), "push-cli-"));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const deckModule = fileURLToPath(new URL("../../../../fixtures/counter-only/src/deck.ts", import.meta.url));
  await writeFile(join(root, "package.json"), JSON.stringify({ name: "Counter" }));
  const built = await buildDeck({ deckModule, outDir: root, profileName: "Counter" });
  await writeCurrent(built.folder, built.id);
  await writeJson(join(built.folder, "status.json"), { id: built.id, state: "running", protocol: 1, profileKey: built.profileKey, at: new Date(0).toISOString() });
  const result = await command([cli, "push", deckModule, "--out", root, "--timeout", "0.1"], root);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("No shell answered");
  expect(result.stdout).not.toContain("open");
}, 30_000);

/** Run only our CLI, with a disposable home and no inherited credentials. */
function command(args: string[], home: string): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { timeout: 20_000, cwd: home, env: { HOME: home, PATH: "/usr/bin:/bin:/usr/sbin:/sbin", __CFBundleIdentifier: "com.elgato.StreamDeck", USER: "sentinel", LOGNAME: "sentinel", SHELL: "/bin/zsh", TMPDIR: home } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (data: Buffer) => { stdout += data.toString(); });
    child.stderr.on("data", (data: Buffer) => { stderr += data.toString(); });
    child.on("error", reject);
    child.on("close", (code) => { resolve({ code, stdout, stderr }); });
  });
}

it("UAT: a worker draws through the seam under the app's Node flags, argv, environment and bare PATH", async () => {
  const p = await project();
  const harness = join(p.root, "uat.mjs");
  await writeFile(harness, `
    import { Worker } from 'node:worker_threads';
    const clock = new BigInt64Array(new SharedArrayBuffer(16));
    const worker = new Worker(${JSON.stringify(join(p.options.folder, p.oldId ?? "", "worker.js"))}, { workerData: { profileName: ${JSON.stringify(p.options.profileKey.name)}, clock: clock.buffer } });
    worker.on('error', error => { console.error(error); process.exitCode = 1; });
    worker.on('message', message => {
      if (message.type === 'time') { Atomics.store(clock, 1, BigInt(Date.now())); Atomics.add(clock, 0, 1n); Atomics.notify(clock, 0); }
      if (message.type === 'mounted') worker.postMessage({ type: 'replay', appearances: [{slot:'key',kind:'key',deviceId:'emulated',coordinates:{row:0,column:0},pageIndex:0}] });
      if (message.type === 'command') {
        if (message.method === 'setKeyImage') {
          const svg = Buffer.from(message.args[1].split(',')[1], 'base64').toString();
          if (!svg.includes('>0<')) throw new Error('Counter did not draw its initial label');
          console.log('initial counter drawn');
          worker.terminate();
        }
        worker.postMessage({type:'reply',id:message.id});
      }
    });
  `);
  const result = await command(["--no-global-search-paths", "--enable-source-maps", harness, "-port", "28196", "-pluginUUID", "sentinel-plugin", "-registerEvent", "registerPlugin", "-info", JSON.stringify({ application: { version: "7.6.0.23012" }, devicePixelRatio: 2, devices: [{ id: "emulated", type: 13, size: { columns: 9, rows: 4 } }] })], p.home);
  expect(result).toEqual({ code: 0, stdout: "initial counter drawn\n", stderr: "" });
}, 30_000);

it("replays the page currently shown rather than resetting to the first page", async () => {
  const p = await project();
  await writeFile(p.deckModule, (await readFile(p.deckModule, "utf8")).replace('pages: [home]', 'pages: [home, page("Work", [at(0, 0, counter())])]'));
  // A changed profile is installed by a new emulation, never updated by a swap.
  const packed = await packDeck({ deckModule: p.deckModule, outDir: join(p.root, "two-pages"), profileName: "sample-deck" });
  const config = JSON.parse(await readFile(join(packed.stageDir, "bin/live.json"), "utf8")) as { folder: string; profileKey: ProfileKey };
  const app = emulateStreamDeckApp({ profile: profileLayout(packed.deck), collapseInstallWait: true });
  const shell = await startShell(app, { ...config, env: { HOME: p.home, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" }, log: () => undefined });
  cleanup.push(() => shell.stop());
  app.install();
  await until(() => { expect(app.imageCommands.length).toBe(42); });
  app.swipe("next");
  const slot = app.slotAt({ kind: "key", row: 0, column: 0 });
  await until(() => { expect(image(app, slot)).toContain(">0<"); });
  const counter = join(p.root, "src/keys/counter.tsx");
  await writeFile(counter, (await readFile(counter, "utf8")).replace('String(taps)', '"Work label"'));
  expect((await pushDeck({ deckModule: p.deckModule, outDir: join(p.root, "two-pages"), profileName: "sample-deck", timeoutMs: 10_000 })).code).toBe(0);
  expect(app.shownPage()).toBe(1);
  expect(app.slotAt({ kind: "key", row: 0, column: 0 })).toBe(slot);
  expect(image(app, slot).replace(/<[^>]*>/g, " ")).toMatch(/Work\s+label/);
  expect(app.pageRequests).toEqual([]);
}, 30_000);

it("draws the missing-project message when the watched live folder is removed", async () => {
  const p = await project();
  const slot = p.app.slotAt({ kind: "key", row: 0, column: 0 });
  await rm(p.options.folder, { recursive: true });
  await until(() => { expect(image(p.app, slot).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ")).toContain("LiquiDeck can't find its deck at"); });
}, 30_000);


it("a stale incompatible status still cannot stand in for a shell answering", async () => {
  const root = await mkdtemp(join(tmpdir(), "push-stale-"));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const deckModule = fileURLToPath(new URL("../../../../fixtures/counter-only/src/deck.ts", import.meta.url));
  const built = await buildDeck({ deckModule, outDir: root, profileName: "Counter" });
  await writeJson(join(built.folder, "status.json"), { id: built.id, state: "running", protocol: 99, profileKey: built.profileKey, at: new Date(0).toISOString() });
  expect((await pushDeck({ deckModule, outDir: root, profileName: "Counter", timeoutMs: 100 })).code).toBe(2);
}, 30_000);

it("the refused push's installable can start its intended build after a reinstall", async () => {
  const p = await project();
  await writeFile(p.deckModule, (await readFile(p.deckModule, "utf8")).replace('pages: [home]', 'pages: [home, page("tasks", [])]'));
  expect((await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "sample-deck", timeoutMs: 10_000 })).code).toBe(1);
  await p.shell.stop();
  const config = JSON.parse(await readFile(join(p.packed.stageDir, "bin/live.json"), "utf8")) as { folder: string; profileKey: ProfileKey };
  const installedDeck = await buildDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "sample-deck" });
  const app = emulateStreamDeckApp({ profile: profileLayout(installedDeck.deck), collapseInstallWait: true });
  const shell = await startShell(app, { ...config, env: { HOME: p.home }, log: () => undefined });
  cleanup.push(() => shell.stop());
  app.install();
  await until(() => { expect(app.imageCommands.length).toBe(42); });
  // The shell writes the pointer and the status after the redraw, so wait for both.
  await until(async () => {
    expect(await readCurrent(config.folder)).toBe(installedDeck.id);
    expect((await readStatus(config.folder))?.state).toBe("running");
  });
}, 30_000);

it("drops commands from a retired old worker, even those sent during stop", async () => {
  const p = await project(async (path) => {
    const original = await readFile(path, "utf8");
    // This deliberately disobedient worker emits an SDK command before its
    // graceful-stop handler answers; the attachment boundary must reject it.
    await writeFile(path, `import { parentPort as oldPort } from 'node:worker_threads';
      oldPort.on('message', message => {
        if (message.type === 'stop') oldPort.postMessage({ type:'command', id:999999, method:'showDevicePage', args:['emulated',0] });
      });\n${original}`);
  });
  const counter = join(p.root, "src/keys/counter.tsx");
  await writeFile(counter, (await readFile(counter, "utf8")).replace('String(taps)', '"Updated"'));
  expect((await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "sample-deck", timeoutMs: 10_000 })).code).toBe(0);
  expect(p.app.pageRequests).toEqual([]);
  expect(p.app.alerts).toEqual([]);
  expect((await readStatus(p.options.folder))?.state).toBe("running");
}, 30_000);

it("shows the missing-project picture even when the folder was gone before startup", async () => {
  const p = await project();
  await p.shell.stop();
  await rm(p.options.folder, { recursive: true });
  const app = emulateStreamDeckApp({ profile: profileLayout(p.packed.deck), collapseInstallWait: true });
  const shell = await startShell(app, { ...p.options, log: () => undefined });
  cleanup.push(() => shell.stop());
  app.install();
  await until(() => { expect(app.imageCommands.length).toBe(36); });
  expect(image(app, app.slotAt({ kind: "key", row: 0, column: 0 })).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ")).toContain("LiquiDeck can't find its deck at");
}, 30_000);


it("an attached worker crash must alert and an identical push must mount and redraw a fresh worker", async () => {
  const logs: string[] = [];
  const p = await project(undefined, {
    log: (line) => { logs.push(line); },
    async prepare(root) {
      const deck = join(root, "src/deck.ts");
      const trigger = join(root, "timer-trigger");
      await writeFile(trigger, "calm");
      const code = await readFile(deck, "utf8");
      await writeFile(deck, `import { readFileSync } from "node:fs";
        setInterval(() => {
          if (readFileSync(${JSON.stringify(trigger)}, "utf8") === "crash") throw new Error("sentinel timer crash");
        }, 10);\n${code}`);
    },
  });
  const slot = p.app.slotAt({ kind: "key", row: 0, column: 0 });
  p.app.tap({ row: 0, column: 0 });
  await until(() => { expect(image(p.app, slot)).toContain(">1<"); });
  await writeFile(join(p.root, "timer-trigger"), "crash");
  await until(async () => {
    expect(logs.some((line) => line.includes("sentinel timer crash"))).toBe(true);
    expect(p.app.alerts).toHaveLength(36);
    expect((await readStatus(p.options.folder))?.state).toBe("refused");
  });
  const before = p.app.imageCommands.length;
  await writeFile(join(p.root, "timer-trigger"), "calm");
  const result = await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "sample-deck", timeoutMs: 10_000 });
  expect(result.code).toBe(0);
  expect(await readCurrent(p.options.folder)).toBe(p.oldId);
  expect((await readStatus(p.options.folder))?.state).toBe("running");
  expect(p.app.imageCommands.length - before).toBe(42);
  expect(image(p.app, slot)).toContain(">0<");
  expect(p.app.alerts).toHaveLength(36);
}, 30_000);

it("a stale push request must not replace the newer build selected by pack", async () => {
  const p = await project();
  const counter = join(p.root, "src/keys/counter.tsx");
  const original = await readFile(counter, "utf8");
  await writeFile(counter, original.replace('String(taps)', '"Build A"'));
  expect((await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "sample-deck", timeoutMs: 10_000 })).code).toBe(0);
  const pushedId = await readCurrent(p.options.folder);
  await p.shell.stop();
  await writeFile(counter, original.replace('String(taps)', '"Build B"'));
  const packed = await packDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "sample-deck" });
  const selectedId = await readCurrent(p.options.folder);
  expect(selectedId).not.toBe(pushedId);
  const app = emulateStreamDeckApp({ profile: profileLayout(packed.deck), collapseInstallWait: true });
  const shell = await startShell(app, { ...p.options, env: { HOME: p.home }, log: () => undefined });
  cleanup.push(() => shell.stop());
  app.install();
  await until(() => { expect(app.imageCommands.length).toBe(42); });
  expect(await readCurrent(p.options.folder)).toBe(selectedId);
  expect((await readStatus(p.options.folder))?.id).toBe(selectedId);
  expect(image(app, app.slotAt({ kind: "key", row: 0, column: 0 })).replace(/<[^>]*>/g, " ")).toMatch(/Build\s+B/);
}, 30_000);


it.each(["removed while running", "absent at startup"] as const)("a missing live folder %s must recover when restored", async (order) => {
  const p = await project();
  // The shell re-arms its folder watcher on a five-second retry; deliver it
  // when the folder is back instead of waiting it out.
  const retries = ownDeadlines(5_000, cleanup);
  const parked = join(p.root, "parked-live");
  let app = p.app;
  if (order === "absent at startup") {
    await p.shell.stop();
    await rename(p.options.folder, parked);
    app = emulateStreamDeckApp({ profile: profileLayout(p.packed.deck), collapseInstallWait: true });
    const shell = await startShell(app, { ...p.options, env: { HOME: p.home }, log: () => undefined });
    cleanup.push(() => shell.stop());
    app.install();
    await until(() => { expect(app.imageCommands).toHaveLength(36); });
  } else {
    await rename(p.options.folder, parked);
  }
  const slot = app.slotAt({ kind: "key", row: 0, column: 0 });
  // The missing-folder picture is a whole visible-key outcome, not merely
  // the first paced send. Finish it before measuring the recovery replay.
  await until(() => {
    for (let row = 0; row < 4; row += 1) for (let column = 0; column < 9; column += 1) {
      expect(image(app, app.slotAt({ kind: "key", row, column })).replace(/<[^>]*>/g, " ").replace(/\s+/g, " "))
        .toContain("LiquiDeck can't find its deck at");
    }
  });
  const priorStatus = await readStatus(parked);
  const before = app.imageCommands.length;
  // Startup may refuse before the installed slots are known and alert the keys
  // that appear meanwhile; only an alert caused by the restoration is wrong.
  const alertsBefore = app.alerts.length;
  await rename(parked, p.options.folder);
  await until(async () => {
    retries.expire();
    const restored = await readStatus(p.options.folder);
    expect(restored?.state).toBe("running");
    expect(restored?.id).toBe(p.oldId);
    expect(restored?.at).not.toBe(priorStatus?.at);
    expect(image(app, slot)).toContain(">0<");
  });
  expect(app.imageCommands.length - before).toBe(42);
  expect(app.slotAt({ kind: "key", row: 0, column: 0 })).toBe(slot);
  expect(app.pageRequests).toEqual([]);
  expect(app.alerts.slice(alertsBefore)).toEqual([]);
  expect(await readCurrent(p.options.folder)).toBe(p.oldId);
  expect((await readStatus(p.options.folder))?.state).toBe("running");
}, 30_000);

/** A still deck whose visible labels and tap state identify the logical page, without live data. */
function routeDeck(names: readonly string[], layer: "none" | "dial" | "strip" = "none", device = 13): string {
  return `import { defineDeck, page, at, key, state, dial, stripLayer, showPage } from "@liquideck/core";
    const count = state({ initial: 0, on: { add: n => n + 1 } });
    const text = value => ({ type: "text", x: 30, y: 40, children: [value] });
    export default defineDeck({ device: ${String(device)}, pages: ${JSON.stringify(names)}.map((name, index, names) => page(name, [
      at(0, 0, key({ read: v => v.state(count), show: n => text(name + ":" + n), tap: () => count.add() })),
      at(0, 1, key({ show: () => text("Next"), tap: () => showPage(names[(index + 1) % names.length]) }))
    ])), ${layer === "dial" ? 'dials: { 1: dial({ show: () => text("DIAL") }) }' : layer === "strip" ? 'strip: stripLayer({ show: () => text("STRIP") })' : ''} });`;
}

it.each([
  [["Home", "Renamed", "Tasks"], "Renamed"],
  [["Tasks", "Home", "Work"], "Home"],
] as const)("reloads same-count pages %j at physical index 1, then swipes and deck navigation agree", async (names, expected) => {
  const p = await project(undefined, { prepare: root => writeFile(join(root, "src/deck.ts"), routeDeck(["Home", "Work", "Tasks"])) });
  const beforeSwipe = p.app.imageCommands.length;
  p.app.swipe("next");
  const slot = p.app.slotAt({ kind: "key", row: 0, column: 0 });
  // Establish the full cached page before measuring the reload; the first
  // key can finish while other slots still await shared transmission capacity.
  await until(() => {
    expect(image(p.app, slot)).toContain("Work:0");
    expect(p.app.imageCommands.length - beforeSwipe).toBe(42);
  });
  const cache = p.app.installedProfile;
  const before = p.app.imageCommands.length;
  await writeFile(p.deckModule, routeDeck(names));
  const result = await command([cli, "push", p.deckModule, "--out", p.outDir], p.root);
  expect(result.code).toBe(0);
  expect(image(p.app, slot)).toContain(`${expected}:0`);
  expect(p.app.imageCommands.length - before).toBe(42);
  expect(p.app.slotAt({ kind: "key", row: 0, column: 0 })).toBe(slot);
  expect(p.app.shownPage()).toBe(1);
  expect(p.app.installedProfile).toEqual(cache);
  expect(p.app.pluginOperations).toEqual(["install"]);
  expect(p.app.pageRequests).toEqual([]);
  p.app.tap({ row: 0, column: 0 });
  await until(() => { expect(image(p.app, slot)).toContain(`${expected}:1`); });
  p.app.swipe("next");
  await until(() => { expect(image(p.app, p.app.slotAt({ kind: "key", row: 0, column: 0 }))).toContain(`${names[2]}:1`); });
  expect(p.app.pageRequests).toEqual([]);
  p.app.tap({ row: 0, column: 1 });
  await until(() => { expect(p.app.shownPage()).toBe(0); expect(image(p.app, p.app.slotAt({ kind: "key", row: 0, column: 0 }))).toContain(`${names[0]}:1`); });
  expect(p.app.pageRequests.map(request => request.pageIndex)).toEqual([0]);
}, 30_000);

it.each(["dial", "strip"] as const)("adds the first and removes the last %s on the cached installed slots", async layer => {
  const p = await project(undefined, { prepare: root => writeFile(join(root, "src/deck.ts"), routeDeck(["Home"])) });
  const slot = p.app.slotAt({ kind: "slice", dial: 1 });
  const blank = image(p.app, slot);
  const cache = p.app.installedProfile;
  for (const next of [layer, "none"] as const) {
    const before = p.app.imageCommands.length;
    await writeFile(p.deckModule, routeDeck(["Home"], next));
    expect((await command([cli, "push", p.deckModule, "--out", p.outDir], p.root)).code).toBe(0);
    expect(p.app.imageCommands.length - before).toBe(42);
    expect(p.app.slotAt({ kind: "slice", dial: 1 })).toBe(slot);
    if (next === "none") expect(image(p.app, slot)).toBe(blank);
    else expect(image(p.app, slot)).toContain(layer.toUpperCase());
  }
  expect(p.app.installedProfile).toEqual(cache);
  expect(p.app.pluginOperations).toEqual(["install"]);
  expect(p.app.pageRequests).toEqual([]);
}, 30_000);

it.each([
  ["removed page", ["Home"], 13, "sample-deck", /removes.*page/],
  ["profile name", ["Home", "Work"], 13, "Other", /profile name/],
] as const)("refuses a changed %s with CLI exit 1 and keeps the old deck usable", async (_change, names, device, profileName, reason) => {
  const p = await project(undefined, { prepare: root => writeFile(join(root, "src/deck.ts"), routeDeck(["Home", "Work"])) });
  const before = [...p.app.imageCommands];
  await writeFile(p.deckModule, routeDeck(names, "none", device));
  await writeFile(join(p.root, "package.json"), JSON.stringify({ name: profileName, type: "module" }));
  const result = await command([cli, "push", p.deckModule, "--out", p.outDir], p.root);
  expect(result.code).toBe(1);
  expect(result.stderr).toMatch(reason);
  expect(result.stderr).toContain(`open '${p.packed.pluginFile}'`);
  expect(await readCurrent(p.options.folder)).toBe(p.oldId);
  expect(p.app.imageCommands).toEqual(before);
  expect(p.app.alerts).toHaveLength(36);
  p.app.tap({ row: 0, column: 0 });
  await until(() => { expect(image(p.app, p.app.slotAt({ kind: "key", row: 0, column: 0 }))).toContain("Home:1"); });
}, 30_000);

it("quotes the installed name-settings shell refusal and gives generic advice", async () => {
  const p = await project();
  await p.shell.stop();
  const before = [...p.app.imageCommands];
  // This stand-in speaks only the old shell's documented refusal/status protocol;
  // it observes the published request even when no watch notification arrives.
  async function answer(): Promise<void> {
    const { id } = await vi.waitFor(async () => {
      const request = await readJson<{ id: string }>(join(p.options.folder, "request.json"));
      if (request === undefined) throw new Error("The push request has not been published.");
      return request;
    }, { timeout: 15_000 });
    await writeJson(join(p.options.folder, "status.json"), { id, state: "refused", reason: "This build uses another protocol; the deck needs a reinstall.", protocol: 1, profileKey: { deviceType: 13, pages: ["Home"], dials: true, name: "sample-deck" }, at: new Date().toISOString() });
  }
  await writeJson(join(p.options.folder, "status.json"), { id: p.oldId, state: "running", protocol: 1, profileKey: { deviceType: 13, pages: ["Home"], dials: true, name: "sample-deck" }, at: new Date(0).toISOString() });
  const [result] = await Promise.all([command([cli, "push", p.deckModule, "--out", p.outDir], p.root), answer()]);
  expect(result.code, result.stderr).toBe(1);
  expect(result.stderr).toBe([
    printedDiagnostic("This build uses another protocol; the deck needs a reinstall."),
    "The installed shell replied using an older protocol.", pushClosingStep, "",
  ].join("\n"));
  expect(await readCurrent(p.options.folder)).toBe(p.oldId);
  expect(p.app.imageCommands).toEqual(before);
}, 30_000);

it("publishes a protocol refusal for an older producer's request", async () => {
  const p = await project();
  await p.shell.stop();
  if (p.oldId === undefined) throw new Error("The installed deck must have a build.");
  const oldBuild = "e".repeat(64);
  await cp(join(p.options.folder, p.oldId), join(p.options.folder, oldBuild), { recursive: true });
  await writeJson(join(p.options.folder, oldBuild, "build.json"), { protocol: 11, profileKey: p.options.profileKey });
  const requestedAt = new Date().toISOString();
  await writeJson(join(p.options.folder, "request.json"), { id: oldBuild, at: requestedAt });
  const app = emulateStreamDeckApp({ profile: profileLayout(p.packed.deck), collapseInstallWait: true });
  const shell = await startShell(app, { ...p.options, env: { HOME: p.home, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" }, log: () => undefined });
  cleanup.push(() => shell.stop());
  await until(async () => {
    const status = await readStatus(p.options.folder);
    expect(status).toMatchObject({ id: oldBuild, protocol: PROTOCOL, state: "refused" });
    expect(status?.reason).toMatch(/protocol.*reinstall/i);
    expect(status?.reason).not.toContain("No shell answered");
    expect((status?.at ?? "") >= requestedAt).toBe(true);
  });
  await writeFile(join(p.options.folder, "wake"), "");
  await new Promise(resolve => setTimeout(resolve, 150));
  expect(await readStatus(p.options.folder)).toMatchObject({ id: oldBuild, protocol: PROTOCOL, state: "refused" });
  app.install();
  await until(async () => { expect(await readStatus(p.options.folder)).toMatchObject({ id: p.oldId, protocol: PROTOCOL, state: "running" }); });
  await writeJson(join(p.options.folder, "request.json"), { id: p.oldId, requestId: "new-request", select: true, at: new Date().toISOString() });
  await until(async () => { expect(await readStatus(p.options.folder)).toMatchObject({ id: p.oldId, protocol: PROTOCOL, state: "running" }); });
}, 30_000);

it("mounts the selected deck after a legacy refusal without watcher notifications", async () => {
  const p = await project();
  await p.shell.stop();
  if (p.oldId === undefined) throw new Error("The installed deck must have a build.");
  const oldBuild = "e".repeat(64);
  await cp(join(p.options.folder, p.oldId), join(p.options.folder, oldBuild), { recursive: true });
  await writeJson(join(p.options.folder, oldBuild, "build.json"), { protocol: 11, profileKey: p.options.profileKey });
  await writeJson(join(p.options.folder, "request.json"), { id: oldBuild, at: new Date().toISOString() });
  const app = emulateStreamDeckApp({ profile: profileLayout(p.packed.deck), collapseInstallWait: true });
  watchGate.folder = p.options.folder;
  const shell = await startShell(app, { ...p.options, env: { HOME: p.home, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" }, log: () => undefined });
  cleanup.push(() => shell.stop());
  expect(watchGate.suppressed).toBe(1);
  expect(await readStatus(p.options.folder)).toMatchObject({ id: oldBuild, state: "refused", protocol: PROTOCOL });
  app.install();
  await until(async () => { expect(await readStatus(p.options.folder)).toMatchObject({ id: p.oldId, state: "running", protocol: PROTOCOL }); });
  expect(app.imageCommands.length).toBeGreaterThan(0);
}, 30_000);

it.each(["device", "protocol"] as const)("the CLI reports altered build %s metadata and retains the old deck", async mismatch => {
  const p = await project(undefined, { prepare: root => writeFile(join(root, "src/deck.ts"), routeDeck(["Home"])) });
  const before = [...p.app.imageCommands];
  await writeFile(p.deckModule, routeDeck(["Home"], "dial"));
  // Build through the same CLI artifact as push so content identity does not
  // depend on whether Vitest imports TypeScript or the consumer imports dist.
  const candidateOut = join(p.root, "candidate");
  expect((await command([cli, "pack", p.deckModule, "--out", candidateOut], p.root)).code).toBe(0);
  const candidateId = await readCurrent(join(candidateOut, "live"));
  if (candidateId === undefined) throw new Error("Pack must select its build.");
  await cp(join(candidateOut, "live", candidateId), join(p.options.folder, candidateId), { recursive: true });
  // The shell must check metadata even when the CLI's description is compatible.
  await writeJson(join(p.options.folder, candidateId, "build.json"), {
    protocol: mismatch === "protocol" ? 99 : PROTOCOL,
    profileKey: { ...p.options.profileKey, ...(mismatch === "device" ? { deviceType: 0 } : {}) },
  });
  const result = await command([cli, "push", p.deckModule, "--out", p.outDir], p.root);
  expect(result.code).toBe(1);
  expect(await readJson(join(p.options.folder, "response.json"))).toBeUndefined();
  expect(result.stderr).toContain('Delete "' + join(p.options.folder, candidateId) + '" and push again.');
  expect(result.stderr).not.toMatch(/reinstall|uninstall|^\s*open /im);
  expect(await readCurrent(p.options.folder)).toBe(p.oldId);
  expect(p.app.imageCommands).toEqual(before);
  expect(p.app.alerts).toEqual([]);
  p.app.tap({ row: 0, column: 0 });
  await until(() => { expect(image(p.app, p.app.slotAt({ kind: "key", row: 0, column: 0 }))).toContain("Home:1"); });
}, 30_000);

it.each([
  undefined,
  { protocol: "unknown", profileKey: {} },
  { protocol: PROTOCOL, profileKey: { deviceType: 13, name: "sample-deck" } },
] as const)("uses build repair for missing or invalid metadata (%j)", async metadata => {
  const p = await project();
  await writeFile(p.deckModule, routeDeck(["Home"], "dial"));
  const candidate = await buildDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "sample-deck" });
  try {
    // Damage the cached candidate before push can announce it to the shell.
    const file = join(candidate.folder, candidate.id, "build.json");
    if (metadata === undefined) await rm(file);
    else await writeJson(file, metadata);
    const result = await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "sample-deck", timeoutMs: 10_000 });
    expect(result.code).toBe(1);
    expect(result.message).toContain('Delete "' + join(candidate.folder, candidate.id) + '" and push again.');
    expect(await readJson(join(p.options.folder, "request.json"))).toBeUndefined();
    expect(result.message).not.toMatch(/reinstall|uninstall|^\s*open /im);
    expect(await readCurrent(p.options.folder)).toBe(p.oldId);
  } finally {
    await candidate.release();
  }
}, 30_000);

it("never acknowledges a name-based cached profile under the index contract", async () => {
  const p = await project();
  await p.shell.stop();
  const app = emulateStreamDeckApp({ profile: profileLayout(p.packed.deck), collapseInstallWait: true });
  const shell = await startShell({
    ...app,
    listen(listeners) {
      app.listen({ ...listeners, slotAppeared(appearance) {
        // A cached old profile returns its old JSON settings. This is wire
        // input validation, not a claim about update-install behavior (U1).
        listeners.slotAppeared({ ...appearance, pageIndex: undefined });
      } });
    },
  }, { ...p.options, env: { HOME: p.home }, log: () => undefined });
  cleanup.push(() => shell.stop());
  app.install();
  await until(() => { expect(app.shownPage()).toBe(0); });
  const result = await command([cli, "push", p.deckModule, "--out", p.outDir], p.root);
  expect(result.code).toBe(1);
  expect(result.stderr).toMatch(/page index.*reinstall/);
  expect(result.stderr).toContain(`open '${p.packed.pluginFile}'`);
  expect(result.stderr).not.toContain(pushClosingStep);
  expect(app.imageCommands).toEqual([]);
  expect(new Set(app.alerts.map(alert => alert.slot)).size).toBe(36);
}, 30_000);

/**
 * A deck's code finds the user's tool directories on its PATH.
 *
 * The temporary directory stands in for one of the user tool directories; no
 * real tool or real home directory is involved. Bare-named commands must be
 * found by a fetch and by an action; an absolute path must run that exact file.
 */
function sentinelDeck(absolute: string): string {
  return `import { defineDeck, page, at, key, defineSource, defineActions, action } from "@liquideck/core";
    import { execFile } from "node:child_process";
    import { writeFile } from "node:fs/promises";
    import { join } from "node:path";
    import { promisify } from "node:util";
    const exec = promisify(execFile);
    const text = value => ({ type: "text", x: 30, y: 40, children: [value] });
    const probe = defineSource({ name: "probe", cadenceMs: 60000, shape: { out: "string" },
      fetch: async () => ({ out: "fetch:" + (await exec("liquideck-sentinel", [])).stdout.trim() }) });
    const { bare, exact } = defineActions({
      bare: action(async () => { await writeFile(join(process.env.HOME, "bare.out"), (await exec("liquideck-sentinel", [])).stdout); }),
      exact: action(async () => { await writeFile(join(process.env.HOME, "exact.out"), (await exec(${JSON.stringify(absolute)}, [])).stdout); }),
    });
    export default defineDeck({ device: 13, pages: [page("Home", [
      at(0, 0, key({ show: () => text("bare"), tap: () => bare() })),
      at(0, 1, key({ show: () => text("exact"), tap: () => exact() })),
      at(0, 2, key({ read: v => v.data(probe), show: ({ value }) => text(value === undefined ? "…" : value.out) })),
    ])] });
`;
}

async function sentinelProject() {
  const tools = await mkdtemp(join(tmpdir(), "deck-tools-"));
  cleanup.push(() => rm(tools, { recursive: true, force: true }));
  const elsewhere = await mkdtemp(join(tmpdir(), "deck-elsewhere-"));
  cleanup.push(() => rm(elsewhere, { recursive: true, force: true }));
  await writeFile(join(tools, "liquideck-sentinel"), "#!/bin/sh\necho from-tool-directory\n", { mode: 0o755 });
  const absolute = join(elsewhere, "liquideck-sentinel");
  await writeFile(absolute, "#!/bin/sh\necho from-absolute-path\n", { mode: 0o755 });
  const p = await project(undefined, {
    prepare: root => writeFile(join(root, "src/deck.ts"), sentinelDeck(absolute)),
    shell: { toolDirectories: [tools] },
    liveData: true,
  });
  return p;
}

it("runs a fetch's command by bare name from a user tool directory on the deck's PATH", async () => {
  const p = await sentinelProject();
  const slot = p.app.slotAt({ kind: "key", row: 0, column: 2 });
  await until(() => { expect(image(p.app, slot)).toContain("fetch:from-tool-directory"); });
}, 30_000);

it("runs an action's command by bare name from a user tool directory on the deck's PATH", async () => {
  const p = await sentinelProject();
  p.app.tap({ row: 0, column: 0 });
  await until(async () => { expect(await readFile(join(p.home, "bare.out"), "utf8")).toBe("from-tool-directory\n"); });
}, 30_000);

it("runs the exact binary when a deck names an absolute path, even beside a same-named tool on the PATH", async () => {
  const p = await sentinelProject();
  p.app.tap({ row: 0, column: 1 });
  await until(async () => { expect(await readFile(join(p.home, "exact.out"), "utf8")).toBe("from-absolute-path\n"); });
}, 30_000);

/**
 * A deck started by a shell with no injected directories gets the production
 * list. The temporary HOME stands in for the user's; no real tool is involved.
 */
it("starts a deck with the production PATH: the system directories, then the user tool directories under its HOME", async () => {
  const deck = `import { defineDeck, page, at, key, defineActions, action } from "@liquideck/core";
    import { writeFile } from "node:fs/promises";
    import { join } from "node:path";
    const text = value => ({ type: "text", x: 30, y: 40, children: [value] });
    const { report } = defineActions({
      report: action(async () => { await writeFile(join(process.env.HOME, "path.out"), process.env.PATH); }),
    });
    export default defineDeck({ device: 13, pages: [page("Home", [
      at(0, 0, key({ show: () => text("report"), tap: () => report() })),
    ])] });
`;
  const p = await project(undefined, { prepare: root => writeFile(join(root, "src/deck.ts"), deck) });
  p.app.tap({ row: 0, column: 0 });
  await until(async () => {
    expect(await readFile(join(p.home, "path.out"), "utf8")).toBe(`/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin:${p.home}/.local/bin:${p.home}/.cargo/bin`);
  });
}, 30_000);

/**
 * With no HOME in the worker's environment the plugin's one home rule leaves
 * the home directories out of a deck's PATH and logs why once; it never falls
 * back to the operating system's home folder.
 */
it("starts a deck with no home directories on its PATH, and logs once why, when its environment has no HOME", async () => {
  const out = join(tmpdir(), `shell-no-home-path-${String(process.pid)}-${String(Date.now())}.out`);
  cleanup.push(() => rm(out, { force: true }));
  const deck = `import { defineDeck, page, at, key, defineActions, action } from "@liquideck/core";
    import { writeFile } from "node:fs/promises";
    const text = value => ({ type: "text", x: 30, y: 40, children: [value] });
    const { report } = defineActions({
      report: action(async () => { await writeFile(${JSON.stringify(out)}, process.env.PATH); }),
    });
    export default defineDeck({ device: 13, pages: [page("Home", [
      at(0, 0, key({ show: () => text("report"), tap: () => report() })),
    ])] });
`;
  const lines: string[] = [];
  const p = await project(undefined, {
    log: (line) => { lines.push(line); },
    prepare: root => writeFile(join(root, "src/deck.ts"), deck),
    shell: { env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin" } },
  });
  p.app.tap({ row: 0, column: 0 });
  await until(async () => { expect(await readFile(out, "utf8")).toBe("/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin"); });
  expect(lines.filter(line => line.includes("HOME is not set"))).toHaveLength(1);
}, 30_000);

/**
 * The home refusal is logged once per shell, not once per worker: a push starts
 * a new worker under the same shell, and a user with no HOME must not get the
 * line again on every push.
 */
it("logs the missing-HOME line once when a push starts a second worker under the same shell", async () => {
  const lines: string[] = [];
  const p = await project(undefined, {
    log: (line) => { lines.push(line); },
    shell: { env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin" } },
  });
  const counter = join(p.root, "src/keys/counter.tsx");
  await writeFile(counter, (await readFile(counter, "utf8")).replace("String(taps)", '"Updated"'));
  const result = await command([cli, "push", p.deckModule, "--out", p.outDir], p.root);
  expect(result.code).toBe(0);
  expect(image(p.app, p.app.slotAt({ kind: "key", row: 0, column: 0 }))).toContain("Updated");
  expect(lines.filter(line => line.includes("HOME is not set"))).toHaveLength(1);
}, 30_000);

/**
 * The secret store follows the `HOME` of the environment the shell starts the
 * deck worker with. These run the whole path a deck's secret takes: the shell
 * hands `deckEnvironment(env)` to the worker, the worker builds its live world
 * on the user's secret store, and the deck's source reads the secret it
 * declares. The temporary HOME holds a sentinel; the probe's name is not one
 * any real secret has, so a store that looked in the real home folder would
 * find nothing and no real secret is read.
 */
const SECRET_SENTINEL = "SENTINEL302";
const SECRET_PROBE = "shellHome302Probe";

/** A one-key deck whose label distinguishes missing credentials from other fetch failures. */
function secretDeck(declares: readonly string[]): string {
  return `import { defineDeck, defineSource, page, at, key } from "@liquideck/core";
    const text = value => ({ type: "text", x: 30, y: 40, children: [value] });
    const probe = defineSource({
      name: "probe",
      cadenceMs: 60000,
      secrets: ${JSON.stringify(declares)},
      shape: { value: "string" },
      fetch: async ({ secrets }) => ({ value: ${declares.length > 0 ? `secrets.${SECRET_PROBE}` : '"no secret"'} }),
    });
    export default defineDeck({ device: 13, pages: [page("Home", [
      at(0, 0, key({ read: view => view.data(probe), show: ({ value, stale, missingSecret }) => {
        if (missingSecret) return text(\`store \${missingSecret.name}\`);
        return text(value === undefined ? (stale ? "stale" : "waiting") : value.value);
      } })),
    ])] });
`;
}

it("a deck's source reads its secret from the HOME the shell starts the worker with", async () => {
  const folder = join(tmpdir(), `shell-home-${String(process.pid)}-${String(Date.now())}`);
  await mkdir(folder);
  cleanup.push(() => rm(folder, { recursive: true, force: true }));
  await storeSecret(folder, SECRET_PROBE, SECRET_SENTINEL);
  const p = await project(undefined, {
    liveData: true,
    prepare: root => writeFile(join(root, "src/deck.ts"), secretDeck([SECRET_PROBE])),
    shell: { env: { HOME: folder, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" } },
  });
  const slot = p.app.slotAt({ kind: "key", row: 0, column: 0 });
  await until(() => { expect(image(p.app, slot)).toContain(SECRET_SENTINEL); });
}, 30_000);

it("shows the store prompt on the key when only a legacy secret file exists", async () => {
  const p = await project(undefined, {
    liveData: true,
    prepare: async root => {
      const folder = join(root, "home", ".config", "liquideck", "secrets");
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, SECRET_PROBE), SECRET_SENTINEL, { mode: 0o600 });
      await writeFile(join(root, "src/deck.ts"), secretDeck([SECRET_PROBE]));
    },
  });
  const slot = p.app.slotAt({ kind: "key", row: 0, column: 0 });
  await until(() => { expect(image(p.app, slot)).toContain(`store ${SECRET_PROBE}`); });
}, 30_000);

it("with no HOME in the worker's environment a deck that declares a secret fails saying so, and one that declares none still mounts", async () => {
  const noHome = { PATH: "/usr/bin:/bin:/usr/sbin:/sbin" };
  const lines: string[] = [];
  const declaring = await project(undefined, {
    liveData: true,
    log: (line) => { lines.push(line); },
    prepare: root => writeFile(join(root, "src/deck.ts"), secretDeck([SECRET_PROBE])),
    shell: { env: noHome },
  });
  const slot = declaring.app.slotAt({ kind: "key", row: 0, column: 0 });
  await until(() => { expect(image(declaring.app, slot)).toContain("stale"); });
  expect(lines.join("\n")).toMatch(/probe: .*HOME is not set/);

  const free = await project(undefined, {
    liveData: true,
    prepare: root => writeFile(join(root, "src/deck.ts"), secretDeck([])),
    shell: { env: noHome },
  });
  await until(() => { expect(image(free.app, free.app.slotAt({ kind: "key", row: 0, column: 0 }))).toContain("no secret"); });
}, 30_000);
