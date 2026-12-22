/**
 * Installed Node packages keep their own CommonJS runtime and package files
 * when the observer bundles user source. These consumers have no app access:
 * importing child_process is inert, and every effect body throws if called.
 */
import { cp, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { ModuleKind, ScriptTarget, transpileModule } from "typescript";
import { afterEach, expect, it } from "vitest";

import type { LoadedDeck } from "../fixtures/deck.ts";
import { loadDeck } from "../fixtures/load-deck.ts";
import { runPaths } from "./run-dir.ts";
import { sealApplies } from "./seal.ts";
import { openSealedRunner } from "./sealed-runner.ts";

/** Only disposable synthetic consumers are owned by this test. */
const temporary: string[] = [];
afterEach(async () => { await Promise.all(temporary.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))); });

/** Both Node builtin spellings must work without calling the imported executor. */
const builtins = ["child_process", "node:child_process"] as const;

/**
 * A local installed package uses builtin imports, computed relative requires,
 * and file globals as ordinary Node code does. Its source crosses the package
 * boundary, so serving it also checks core/testing's shared runtime identity.
 */
async function consumer(builtin: string): Promise<{ dir: string; project: string }> {
  const dir = await mkdtemp(join(tmpdir(), "liquideck-cjs-loader-")); temporary.push(dir);
  const project = join(dir, "project");
  const root = fileURLToPath(new URL("../../", import.meta.url));
  await mkdir(join(project, "src"), { recursive: true });
  for (const name of ["core", "testing"]) {
    const target = join(project, "node_modules/@liquideck", name);
    await mkdir(target, { recursive: true });
    await cp(join(root, "packages", name, "dist"), join(target, "dist"), { recursive: true });
    await cp(join(root, "packages", name, "package.json"), join(target, "package.json"));
  }
  const dependency = join(project, "node_modules/synthetic-cjs/dist");
  await mkdir(join(dependency, "data"), { recursive: true });
  await writeFile(join(project, "package.json"), JSON.stringify({ name: "synthetic-cjs-consumer", private: true, type: "module" }));
  await writeFile(join(project, "tsconfig.json"), JSON.stringify({ compilerOptions: { target: "ES2024", module: "NodeNext", jsx: "react-jsx", jsxImportSource: "@liquideck/core", baseUrl: ".", paths: { "consumer-label": ["src/label.ts"] } } }));
  await writeFile(join(dependency, "../package.json"), JSON.stringify({ name: "synthetic-cjs", type: "commonjs", exports: "./dist/index.cjs" }));
  await writeFile(join(dependency, "data/report.cjs"), '/** Package-private report, loaded relative to the installed module. */\nmodule.exports = { label: "package report" };\n');
  await writeFile(join(dependency, "data/label.txt"), "installed asset");
  await writeFile(join(dependency, "index.cjs"), `/** Native Node loading only; the executor is inspected, never invoked. */
const { exec } = require(${JSON.stringify(builtin)});
const { format } = require("util");
const { basename, join } = require("node:path");
const { readFileSync } = require("node:fs");
const { defineSource } = require("@liquideck/core");
if (typeof exec !== "function") throw new Error("Missing builtin executor");
const relative = "./data/" + "report.cjs";
const report = require(relative);
const asset = readFileSync(join(__dirname, "data/label.txt"), "utf8");
exports.label = format("%s / %s / %s", report.label, asset, basename(__filename));
exports.source = defineSource({ name: "installed-source", shape: { label: "string" }, cadenceMs: 60_000,
  fetch: () => { throw new Error("SYNTHETIC FETCH MUST NEVER RUN"); } });
exports.execute = () => { throw new Error("SYNTHETIC EXEC MUST NEVER RUN"); };
`);
  await writeFile(join(project, "src/label.ts"), '/** A source alias stays bundled as user code. */\nexport const prefix = "consumer";\n');
  await writeFile(join(project, "src/source.ts"), '/** Re-export one installed source through two user modules. */\nexport { source } from "synthetic-cjs";\n');
  // An unreferenced runtime module must still be enumerated, while tests
  // and declarations must never become executable loader entries.
  await writeFile(join(project, "src/unreferenced.ts"), '/** A second exported source is discoverable without a deck import. */\nimport { defineSource } from "@liquideck/core";\nexport const unused = defineSource({ name: "enumerated-source", shape: { count: "integer" }, cadenceMs: 60_000, fetch: () => { throw new Error("UNUSED FETCH MUST NEVER RUN"); } });\n');
  await writeFile(join(project, "src/excluded.test.ts"), 'throw new Error("TEST MODULE MUST NEVER LOAD");\n');
  await writeFile(join(project, "src/excluded.d.ts"), 'throw new Error("DECLARATION MUST NEVER LOAD");\n');
  await writeFile(join(project, "src/deck.tsx"), `/** Synthetic recording deck; action execution is forbidden. */
import { STREAM_DECK_PLUS_XL, action, at, defineActions, defineDeck, key, page } from "@liquideck/core";
import { label } from "synthetic-cjs";
import { prefix } from "consumer-label";
import { source } from "./source.js";
export { source } from "./source.js";
const actions = defineActions({ record: action(() => { throw new Error("SYNTHETIC ACTION MUST NEVER RUN"); }) });
const control = key({ read: (view) => view.data(source),
  show: (reading) => <text fill="#ffffff">{prefix + ": " + (reading.value?.label ?? "waiting") + " / " + label}</text>,
  tap: (reading) => actions.record(reading.value?.label) });
export default defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("Synthetic", [at(0, 0, control)])] });
`);
  return { dir, project };
}

/** The observed result follows authored serving and pressing, never a captured bundle snapshot. */
async function recordsConsumer(loaded: LoadedDeck): Promise<void> {
  expect(loaded.sources.map((source) => source.name).sort()).toEqual(["enumerated-source", "installed-source"]);
  const source = loaded.sources.find((entry) => entry.name === "installed-source");
  if (source === undefined || loaded.inspectSource === undefined) throw new Error("Installed source admission missing");
  expect(await loaded.inspectSource(source, null, null)).toMatchObject({ kind: "polled", before: undefined });
  const live = await loaded.startDeck(loaded.deck, { at: "2026-11-02T10:40" });
  expect(live.key(0, 0).texts).toEqual(["consumer: waiting / package report / installed asset / index.cjs"]);
  await live.serve(source, { label: "served report" });
  await live.replug();
  const texts = ["consumer: served report / package report / installed asset / index.cjs"];
  expect(live.key(0, 0).texts).toEqual(texts);
  expect(loaded.projectTree(live.key(0, 0).shows)).toMatchObject({ texts });
  await live.key(0, 0).tap();
  expect(live.fired).toEqual([{ action: "record", payload: "served report" }]);
}

it.each(builtins)("loads the legitimate %s package directly with native Node require", async (builtin) => {
  const fixture = await consumer(builtin);
  const native = createRequire(join(fixture.project, "package.json"));
  const loaded: unknown = native("synthetic-cjs");
  expect(loaded).toMatchObject({ label: "package report / installed asset / index.cjs", source: { name: "installed-source" } });
});

// Each builtin spelling must load its own installed CommonJS package; sharing a cached package would hide resolution failures.
it.each(builtins)("records an installed %s consumer through the actual observer loader", async (builtin) => {
  const fixture = await consumer(builtin);
  // The output deliberately lives beside the project, as in sealed scoring;
  // bare external imports cannot rely on the output's node_modules ancestry.
  await recordsConsumer(await loadDeck(fixture.project, join(fixture.dir, "deck.mjs")));
}, 15_000);

it.skipIf(process.platform !== "darwin").each(builtins)("records the installed %s consumer under the unchanged seal", async (builtin) => {
  expect(await sealApplies()).toBe(true);
  const fixture = await consumer(builtin);
  const paths = runPaths(fixture.dir);
  await writeFile(paths.record, JSON.stringify({ scenario: "synthetic-loader", turns: [] }));
  const runner = await openSealedRunner(paths);
  try {
    await recordsConsumer(await runner.loadDeck());
    expect(runner.broken).toBeUndefined();
  } finally { await runner.close(); }
});

// A missing asset must be tested in a fresh installation because Node caches successfully required CommonJS packages.
it("keeps a missing package-private asset a real load failure", async () => {
  const fixture = await consumer("child_process");
  await rm(join(fixture.project, "node_modules/synthetic-cjs/dist/data/label.txt"));
  await expect(loadDeck(fixture.project, join(fixture.dir, "missing.mjs"))).rejects.toThrow(/ENOENT.*label\.txt/s);
}, 15_000);

it.skipIf(process.platform !== "darwin")("uses Node's index fallback and shares core identity through an installed workspace link", async () => {
  expect(await sealApplies()).toBe(true);
  const fixture = await consumer("child_process");
  const dependency = join(fixture.project, "node_modules/synthetic-cjs");
  // Node ignores the bundler-only module field and falls back to index.js.
  // A poisoned alternative distinguishes package semantics from bundler entry
  // selection without running an effect or accepting either entry as valid.
  await writeFile(join(dependency, "package.json"), JSON.stringify({ name: "synthetic-cjs", type: "commonjs", module: "./poison.cjs" }));
  await writeFile(join(dependency, "index.js"), 'module.exports = require("./dist/index.cjs");\n');
  await writeFile(join(dependency, "poison.cjs"), 'throw new Error("BUNDLER-ONLY ENTRY MUST NEVER LOAD");\n');
  const linked = join(fixture.project, "installed/core");
  await mkdir(join(fixture.project, "installed"));
  await rename(join(fixture.project, "node_modules/@liquideck/core"), linked);
  await symlink("../../installed/core", join(fixture.project, "node_modules/@liquideck/core"));
  const native = createRequire(join(fixture.project, "package.json"));
  const loaded: unknown = native("synthetic-cjs");
  expect(loaded).toMatchObject({ label: "package report / installed asset / index.cjs", source: { name: "installed-source" } });
  // Use the actual Node child: Vitest transforms an ESM workspace link target
  // outside node_modules into a separate module from Node's native require.
  const paths = runPaths(fixture.dir);
  await writeFile(paths.record, JSON.stringify({ scenario: "synthetic-linked-loader", turns: [] }));
  const runner = await openSealedRunner(paths);
  try { await recordsConsumer(await runner.loadDeck()); }
  finally { await runner.close(); }
  // The same Node entry contract excludes a bundler-only exports condition.
  await writeFile(join(dependency, "package.json"), JSON.stringify({ name: "synthetic-cjs", type: "commonjs", exports: { module: "./poison.cjs", default: "./dist/index.cjs" } }));
  const conditional = await openSealedRunner(paths);
  try { await recordsConsumer(await conditional.loadDeck()); }
  finally { await conditional.close(); }
});

it.skipIf(process.platform !== "darwin").each(["module-sync", "node-addons"])("matches default native Node import and require for the %s condition", async (condition) => {
  expect(await sealApplies()).toBe(true);
  const fixture = await consumer("child_process");
  const dependency = join(fixture.project, "node_modules/synthetic-node-condition");
  await mkdir(dependency);
  await writeFile(join(dependency, "package.json"), JSON.stringify({ name: "synthetic-node-condition", type: "module", exports: { [condition]: "./native.js", default: "./poison.js" } }));
  // Both native branches are inert synchronous ESM, including node-addons:
  // the condition selects ordinary JS here, never a native addon or app call.
  await writeFile(join(dependency, "native.js"), `/** Synchronous native-condition sentinel. */\nexport const label = ${JSON.stringify(condition)};\n`);
  await writeFile(join(dependency, "poison.js"), 'export const label = "poison"; throw new Error("NATIVE NODE CONDITION WAS SKIPPED");\n');
  const deck = join(fixture.project, "src/deck.tsx");
  await writeFile(deck, `import { label as nodeEntry } from "synthetic-node-condition";\nif (nodeEntry !== ${JSON.stringify(condition)}) throw new Error("Wrong Node condition");\n${await readFile(deck, "utf8")}`);
  const paths = runPaths(fixture.dir);
  await writeFile(paths.record, JSON.stringify({ scenario: "synthetic-node-conditions", turns: [] }));
  const runner = await openSealedRunner(paths);
  try {
    // This Node command inherits neither Vitest's runtime transforms nor its
    // development condition. It uses the seal's default Node24 environment.
    const control = await runner.node(["--input-type=module", "-e", 'import { createRequire } from "node:module"; const native = createRequire(process.cwd() + "/package.json"); const required = native("synthetic-node-condition"); const imported = await import("synthetic-node-condition"); console.log(JSON.stringify({ node: process.version, required: required.label, imported: imported.label }));']);
    console.log(`Native Node ${condition} control: ${control.output.trim()}`);
    expect(control.ok).toBe(true);
    expect(JSON.parse(control.output)).toEqual({ node: process.version, required: condition, imported: condition });
    await recordsConsumer(await runner.loadDeck());
    expect(runner.broken).toBeUndefined();
  } finally { await runner.close(); }
});

/**
 * A previously bundleable dependency has separate native import/require
 * entries. Its require branch uses only a literal package-private import,
 * so a comparison with the earlier bundling loader isolates source require
 * externalization from the distinct builtin/file-global package repair.
 */
async function sourceRequireConsumer(syntax: "import-equals" | "literal" | "computed"): Promise<{ dir: string; project: string }> {
  const fixture = await consumer("child_process");
  await writeFile(join(fixture.project, "node_modules/synthetic-cjs/dist/index.cjs"), `/** Pure declaration package for source-require isolation; no effects run. */
const { defineSource } = require("@liquideck/core");
exports.source = defineSource({ name: "installed-source", shape: { label: "string" }, cadenceMs: 60_000,
  fetch: () => { throw new Error("SYNTHETIC FETCH MUST NEVER RUN"); } });
`);
  const dependency = join(fixture.project, "node_modules/synthetic-source-require");
  await mkdir(dependency);
  await writeFile(join(dependency, "package.json"), JSON.stringify({ name: "synthetic-source-require", type: "module", exports: { import: "./import.mjs", require: "./require.cjs" } }));
  await writeFile(join(dependency, "import.mjs"), '/** Native ESM entry is distinct from the require branch. */\nexport const label = "import-only";\n');
  await writeFile(join(dependency, "private.cjs"), '/** Literal private dependency was bundleable before externalization. */\nexports.label = "package report / installed asset / index.cjs";\n');
  await writeFile(join(dependency, "require.cjs"), '/** Native CommonJS entry; executable effects remain forbidden. */\nexports.label = require("./private.cjs").label;\nexports.execute = () => { throw new Error("SYNTHETIC EXEC MUST NEVER RUN"); };\n');
  const declaration = syntax === "import-equals" ? 'import required = require("synthetic-source-require");'
    : syntax === "literal" ? 'const required = require("synthetic-source-require");'
      : 'const packageName = "synthetic-source-require"; const required = require(packageName);';
  const deck = join(fixture.project, "src/deck.tsx");
  await writeFile(deck, (await readFile(deck, "utf8")).replace('import { label } from "synthetic-cjs";', `${declaration}
import { label as importLabel } from "synthetic-source-require";
if (importLabel !== "import-only") throw new Error("Import condition was replaced by require semantics");
const label = required.label;
const alias = require("consumer-label");
if (alias.prefix !== "consumer") throw new Error("Source require alias was not bundled");`));
  // TypeScript's NodeNext emitter supplies the native ESM import=require
  // control. Executing its output in the sealed Node child avoids Vitest's
  // module transforms and does not require any runtime compatibility flag.
  const control = transpileModule('import required = require("synthetic-source-require"); import { label as imported } from "synthetic-source-require"; console.log(JSON.stringify({ node: process.version, required: required.label, imported }));', {
    fileName: "native-control.mts", compilerOptions: { module: ModuleKind.NodeNext, target: ScriptTarget.ES2024 }, reportDiagnostics: true,
  });
  expect(control.diagnostics).toEqual([]);
  await writeFile(join(fixture.project, "native-control.mjs"), control.outputText);
  return fixture;
}

it.skipIf(process.platform !== "darwin").each(["import-equals", "literal"] as const)("preserves source-level %s installed requires with native entry selection", async (syntax) => {
  expect(await sealApplies()).toBe(true);
  const fixture = await sourceRequireConsumer(syntax);
  const paths = runPaths(fixture.dir);
  await writeFile(paths.record, JSON.stringify({ scenario: "synthetic-source-require", turns: [] }));
  const runner = await openSealedRunner(paths);
  try {
    const control = await runner.node(["native-control.mjs"]);
    console.log(`Native Node source ${syntax} control: ${control.output.trim()}`);
    expect(control.ok).toBe(true);
    expect(JSON.parse(control.output)).toEqual({ node: process.version, required: "package report / installed asset / index.cjs", imported: "import-only" });
    await recordsConsumer(await runner.loadDeck());
    expect(runner.broken).toBeUndefined();
  } finally { await runner.close(); }
});

it.skipIf(process.platform !== "darwin")("does not enable unsupported computed source requires", async () => {
  expect(await sealApplies()).toBe(true);
  const fixture = await sourceRequireConsumer("computed");
  const paths = runPaths(fixture.dir);
  await writeFile(paths.record, JSON.stringify({ scenario: "synthetic-computed-require", turns: [] }));
  const runner = await openSealedRunner(paths);
  try { await expect(runner.loadDeck()).rejects.toThrow(/Dynamic require of .*synthetic-source-require.* is not supported/); }
  finally { await runner.close(); }
});

it.skipIf(process.platform !== "darwin")("keeps source-required packages' builtin and file context native", async () => {
  expect(await sealApplies()).toBe(true);
  const fixture = await consumer("child_process");
  const deck = join(fixture.project, "src/deck.tsx");
  await writeFile(deck, (await readFile(deck, "utf8")).replace('import { label } from "synthetic-cjs";', 'import required = require("synthetic-cjs");\nconst label = required.label;'));
  const paths = runPaths(fixture.dir);
  await writeFile(paths.record, JSON.stringify({ scenario: "synthetic-source-require-files", turns: [] }));
  const runner = await openSealedRunner(paths);
  try {
    // The identical package must read its own asset and computed private
    // require under both native Node and the source-require adapter.
    const control = await runner.node(["--input-type=module", "-e", 'import { createRequire } from "node:module"; console.log(createRequire(process.cwd() + "/package.json")("synthetic-cjs").label);']);
    expect(control.ok).toBe(true);
    expect(control.output.trim()).toBe("package report / installed asset / index.cjs");
    await recordsConsumer(await runner.loadDeck());
    expect(runner.broken).toBeUndefined();
  } finally { await runner.close(); }
});

/** Package-private files belong to one installation, even for identical consumers. */
it("keeps each consumer's package asset edits private", async () => {
  const changed = await consumer("child_process");
  const untouched = await consumer("child_process");
  await rm(join(changed.project, "node_modules/synthetic-cjs/dist/data/label.txt"));
  expect(changed.project).not.toBe(untouched.project);
  expect(await readFile(join(untouched.project, "node_modules/synthetic-cjs/dist/data/label.txt"), "utf8")).toBe("installed asset");
  const native = createRequire(join(untouched.project, "package.json"));
  expect(native("synthetic-cjs")).toMatchObject({ label: "package report / installed asset / index.cjs" });
});
