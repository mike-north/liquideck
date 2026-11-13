/**
 * Loading a user project's deck into the process that calls: bundle the
 * project's `src/` and import the bundle. Installed packages stay native
 * Node modules, with their own resolution, module identity and file globals.
 *
 * Kept-source admission supports record initial data only. Public source faces
 * expose no kind signal: a settled empty array produces feed-shaped evidence
 * (and fails kept-kind admission), while a non-empty array fails the unexpected
 * Reading check. Source-named shape errors cannot be guaranteed for arrays.
 *
 * Importing the bundle runs the project's code here: every module's
 * top-level code, and whatever it imports from the project's
 * `node_modules`, runs with this process's files, network and environment.
 * So this is called only on code this repository wrote (a fixture, a
 * recorded scenario's change, a test's project), or inside the sealed
 * child that scores a run (`../evals/scoring-child.ts`). Scoring an
 * agent's project goes through `../evals/sealed-runner.ts`, and a
 * dependency-cruiser rule keeps the rest of `scripts/evals/` from
 * importing this module.
 */
import { readdir } from "node:fs/promises";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";

import { build } from "esbuild";

import { isRuntimeSource } from "./deck.ts";
import type { LoadedDeck } from "./deck.ts";
import { parseSourceInspection } from "./source-inspection.ts";

/** Every module file under a directory, `.ts` and `.tsx`, declarations and tests left out. */
async function moduleFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  return entries
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !/\.d\.ts$|\.test\.tsx?$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

/**
 * Bundle and import a user project: its deck, every module under `src/`,
 * and its own test deck and projection.
 *
 * The entry is written as text and resolved from the project, so the
 * framework comes from the project's `node_modules`, and esbuild reads the
 * project's `tsconfig.json`, so JSX goes through the project's own
 * `jsxImportSource`. esbuild works from the project, so a bundling error
 * names the project's files from it wherever the caller runs. Installed
 * package imports resolve using Node24's default entry conditions to absolute
 * files before being externalized. The bundle may live outside the project,
 * but packages must still come from its
 * installation. Node owns their transitive imports, CommonJS require and
 * package-relative files; no package body is rewritten into an ESM wrapper.
 * Statically resolved source requires use a private bundled adapter to native
 * createRequire for that exact installed entry. They retain require-condition
 * selection without supplying a global require or enabling computed requires.
 * Source aliases still resolve and bundle as user source. The bundle is
 * imported with a fresh query string so user source evaluates again on a
 * re-run; installed packages retain Node's normal module cache and identity.
 *
 * @param project - The project, with `src/deck.ts` or `src/deck.tsx`.
 * @param bundleFile - Where to write the bundle.
 * @returns The deck, the sources and the runtime.
 * @throws Error when bundling fails, there is no deck module, or the bundle
 * lacks what the harness needs.
 */
export async function loadDeck(project: string, bundleFile: string): Promise<LoadedDeck> {
  const files = await moduleFiles(join(project, "src"));
  const deckFile = files.find((file) => /^src\/deck\.tsx?$/.test(relative(project, file)));
  if (deckFile === undefined) {
    throw new Error("the project has no src/deck.ts or src/deck.tsx to default-export its deck.");
  }
  const specifier = (file: string): string => JSON.stringify(`./${relative(project, file)}`);
  const contents = [
    `export { default as deck } from ${specifier(deckFile)};`,
    `export { startDeck } from "@liquideck/testing";`,
    `export { projectTree } from "@liquideck/core";`,
    `import { startDeck as inspectStart } from "@liquideck/testing";`,
    `import { STREAM_DECK_PLUS_XL, at, defineDeck, key, page } from "@liquideck/core";`,
    // Only existing public APIs compose this source-only recording deck.
    // It is not a question lifecycle, body execution or subject export.
    `export async function inspectSource(source, keep, event) {`,
    `  let reading; let clock;`,
    `  const control = key({ read: (view) => { clock = view.now; return view.data(source); }, show: (value) => { reading = value; return null; } });`,
    `  const probe = defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("Source admission", [at(0, 0, control)])] });`,
    `  const live = await inspectStart(probe, { at: "2026-11-02T10:40" });`,
    // Kept loads settle asynchronously. An unanswered poll stays unanswered
    // through this idempotent read; no serve, retry or clock step is introduced.
    // Settled arrays use feed-compatible evidence because public source faces
    // cannot distinguish them from kept arrays. Mapping kind checks still
    // refuse an incompatible kept source; array diagnostics cannot promise its name.
    `  if (keep === null && !Array.isArray(reading?.value)) {`,
    `    const initial = reading?.value === undefined ? (await live.read(source)).value : reading.value;`,
    `    if (initial !== undefined) {`,
    `      if (initial === null || typeof initial !== "object" || Array.isArray(initial) || initial instanceof Date) {`,
    `        const shape = initial === null ? "null" : Array.isArray(initial) ? "array" : initial instanceof Date ? "date" : typeof initial;`,
    `        throw new Error('Source "' + source.name + '" has unsupported initial shape (' + shape + '); kept-source admission supports records only and feeds require a retention bound.');`,
    `      }`,
    `      const after = (await live.read(source)).value;`,
    `      return { purpose: "whole-deck-source-admission", at: "2026-11-02T10:40", clock, kind: "kept", retained: null, delivered: 0, before: initial, after };`,
    `    }`,
    `  }`,
    `  const before = reading?.value;`,
    `  const kind = before === undefined ? "polled" : Array.isArray(before) && before.length === 0 ? "feed" : undefined;`,
    `  if (kind === undefined) throw new Error("Unexpected initial public source Reading");`,
    `  let delivered = 0;`,
    `  if (kind === "feed" && keep !== null) { for (let index = 0; index <= keep; index++) { await live.emit(source, event); delivered++; } }`,
    `  const after = reading?.value;`,
    `  return { purpose: "whole-deck-source-admission", at: "2026-11-02T10:40", clock, kind, retained: kind === "feed" ? after.length : null, delivered, before, after };`,
    `}`,
    ...files.map((file, index) => `import * as m${String(index)} from ${specifier(file)};`),
    `export const modules = [${files.map((_, index) => `m${String(index)}`).join(", ")}];`,
  ].join("\n");
  await build({
    stdin: { contents, resolveDir: project, sourcefile: "eval-entry.ts", loader: "ts" },
    absWorkingDir: project,
    tsconfig: join(project, "tsconfig.json"),
    outfile: bundleFile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node24",
    // Match default Node24 package entry conditions; esbuild supplies the
    // import/require/default branches. This is not a resolver for custom Node
    // flags or conditions, and excludes bundler-only "module" entries.
    // Keep installation paths visible through workspace/pnpm links
    // during bundling; Node then owns realpath-based package identity at load.
    conditions: ["node", "node-addons", "module-sync"],
    mainFields: ["main"],
    preserveSymlinks: true,
    plugins: [{
      name: "native-installed-packages",
      setup(bundler) {
        bundler.onResolve({ filter: /.*/ }, async (args) => {
          // Re-enter esbuild's resolver once, retaining tsconfig aliases and
          // import/require conditions, without recursively calling this hook.
          if (args.pluginData === "native-installed-packages") return undefined;
          const resolved = await bundler.resolve(args.path, { resolveDir: args.resolveDir, importer: args.importer, kind: args.kind, pluginData: "native-installed-packages" });
          if (resolved.path.split(/[/\\]/).includes("node_modules")) {
            // ESM external imports stay native imports. A static source require
            // needs its actual CommonJS value, not esbuild's ESM require shim
            // or a namespace/default-export approximation of that value.
            if (args.kind === "require-call") return { path: resolved.path, namespace: "native-installed-require" };
            return { ...resolved, external: true };
          }
          return undefined;
        });
        bundler.onLoad({ filter: /.*/, namespace: "native-installed-require" }, (args) => ({
          // Only resolver-admitted absolute installed entries reach this
          // adapter. Node owns their private files and transitive resolution;
          // relative user modules and source aliases continue to bundle. Native
          // Node24 builtin access keeps the adapter synchronous CommonJS without
          // an ESM import.meta binding or any injected require/global binding.
          contents: `module.exports = process.getBuiltinModule("node:module").createRequire(${JSON.stringify(args.path)})(${JSON.stringify(args.path)});`,
          loader: "js",
        }));
      },
    }],
    logLevel: "silent",
  });
  const url = pathToFileURL(bundleFile);
  url.searchParams.set("t", String(Date.now()) + String(Math.random()));
  const loaded = (await import(url.href)) as Record<string, unknown>;
  const { deck, startDeck, projectTree, modules } = loaded;
  if (deck === undefined) {
    throw new Error(`${relative(project, deckFile)} has no default export, so there is no deck to mount.`);
  }
  if (typeof startDeck !== "function" || typeof projectTree !== "function" || !Array.isArray(modules)) {
    throw new Error("the project's @liquideck/testing and @liquideck/core do not export startDeck and projectTree.");
  }
  const exported: unknown[] = (modules as unknown[]).flatMap((module) => (typeof module === "object" && module !== null ? (Object.values(module) as unknown[]) : []));
  const sources = [...new Set(exported.filter(isRuntimeSource))];
  return {
    deck,
    sources,
    startDeck: startDeck as LoadedDeck["startDeck"],
    projectTree: projectTree as LoadedDeck["projectTree"],
    inspectSource: async (source, keep, event) => {
      if (!sources.includes(source) || typeof loaded["inspectSource"] !== "function") throw new Error("Source admission requires an actual exported source and the public recording composition.");
      const inspect = loaded["inspectSource"] as (source: unknown, keep: number | null, event: unknown) => Promise<unknown>;
      return parseSourceInspection(await inspect(source, keep, event));
    },
  };
}
