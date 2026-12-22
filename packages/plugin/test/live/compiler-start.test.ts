/** Runtime startup excludes the compiler; only an explicit deck build may initialize it. */
import { spawn } from "node:child_process";
import { appendFile, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build, type BuildOptions } from "esbuild";
import { afterEach, expect, it, vi } from "vitest";
import { useTemporaryHome } from "../temporary-home.js";

useTemporaryHome();
/** Bundled dependencies lose their module boundaries, so retain the actual pack graph. */
const packed = vi.hoisted(() => ({ inputs: [] as string[] }));
vi.mock("esbuild", async importOriginal => {
  const actual = await importOriginal<typeof import("esbuild")>();
  return { ...actual, build: async (options: BuildOptions) => {
    const result = await actual.build({ ...options, metafile: true });
    if (options.outfile?.endsWith("/bin/plugin.js") === true) packed.inputs = Object.keys(result.metafile.inputs);
    return result;
  } };
});
const cleanup: string[] = [];
afterEach(async () => { for (const root of cleanup.splice(0)) await rm(root, { recursive: true, force: true }); });

/** Inspect the dependency graph, rather than assuming that bundling preserved external imports. */
function compilerInputs(inputs: readonly string[]): readonly string[] {
  return inputs.filter(input => /(?:^|\/)typescript(?:\/|$)/.test(input));
}

/** A fresh process per entry prevents a prior unresolved import from hiding a later failure. */
async function load(entry: string): Promise<{ readonly code: number | null; readonly output: string; readonly error: string }> {
  const script = `import { registerHooks } from 'node:module';
    registerHooks({ resolve(specifier, context, nextResolve) {
      if (specifier === 'typescript' || specifier.startsWith('typescript/')) throw new Error('compiler forbidden during startup');
      return nextResolve(specifier, context);
    } });
    try { await import(${JSON.stringify(entry)}); console.log('STARTUP-COMPLETE'); }
    catch (error) { console.error(error.message); process.exitCode = 1; }`;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--input-type=module", "--eval", script], { env: { HOME: process.env["HOME"], PATH: "/usr/bin:/bin:/usr/sbin:/sbin" }, timeout: 10_000 });
    let error = ""; let output = "";
    child.stdout.on("data", (data: Buffer) => { output += data.toString(); });
    child.stderr.on("data", (data: Buffer) => { error += data.toString(); });
    child.once("error", reject); child.once("close", code => { resolve({ code, output, error }); });
  });
}

it.each(["build-deck", "shell"])("imports %s independently without initializing the compiler", async name => {
  expect(await load(new URL(`../../dist/live/${name}.js`, import.meta.url).href)).toEqual({ code: 0, output: "STARTUP-COMPLETE\n", error: "" });
});

it("excludes the compiler from the app entry dependency graph", async () => {
  const entry = fileURLToPath(new URL("../../dist/plugin.js", import.meta.url));
  const graph = await build({ entryPoints: [entry], bundle: true, platform: "node", format: "esm", write: false, metafile: true });
  expect(compilerInputs(Object.keys(graph.metafile.inputs))).toEqual([]);
});

/** A fresh packed shell includes deck analysis, description and artifact graph checks, so construction has its own budget. */
it("excludes the compiler from the actual packed shell and its dependency graph", async () => {
  const scratch = fileURLToPath(new URL("../../../../scratch/", import.meta.url)); await mkdir(scratch, { recursive: true });
  const root = await mkdtemp(join(scratch, "compiler-start-")); cleanup.push(root);
  await symlink(fileURLToPath(new URL("../../../../examples/sample-deck/node_modules", import.meta.url)), join(root, "node_modules"), "dir");
  const deckModule = join(root, "deck.ts");
  await writeFile(deckModule, 'import { defineDeck, page, STREAM_DECK_PLUS_XL } from "@liquideck/core"; export default defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])] });');
  // Internal compiled entries have no separate declarations. Their source
  // signature types this same build while the test exercises the shipped code.
  const compiled: unknown = await import(new URL("../../dist/pack/pack-deck.js", import.meta.url).href);
  const { packDeck } = compiled as typeof import("../../src/pack/pack-deck.js");
  const result = await packDeck({ deckModule, outDir: join(root, "dist"), profileName: "compiler-start" });
  expect(packed.inputs.length).toBeGreaterThan(0);
  expect(compilerInputs(packed.inputs)).toEqual([]);
  const packedGraph = await build({ entryPoints: [join(result.stageDir, "bin/plugin.js")], bundle: true, platform: "node", format: "esm", write: false, metafile: true });
  expect(compilerInputs(Object.keys(packedGraph.metafile.inputs))).toEqual([]);
  // The final-artifact check must also recognize an eager external import
  // introduced after bundling, rather than depending only on the pack graph.
  await appendFile(join(result.stageDir, "bin/plugin.js"), '\nimport "typescript";\n');
  const changed = await build({ entryPoints: [join(result.stageDir, "bin/plugin.js")], bundle: true, platform: "node", format: "esm", write: false, metafile: true });
  expect(compilerInputs(Object.keys(changed.metafile.inputs)).length).toBeGreaterThan(0);
}, 15_000);

it("detects an eager compiler import in both an import process and a bundle", async () => {
  const scratch = fileURLToPath(new URL("../../../../scratch/", import.meta.url)); await mkdir(scratch, { recursive: true });
  const root = await mkdtemp(join(scratch, "compiler-control-")); cleanup.push(root);
  const entry = join(root, "eager.mjs"); await writeFile(entry, 'import "typescript";');
  const result = await load(pathToFileURL(entry).href);
  expect(result.code).toBe(1); expect(result.output).toBe(""); expect(result.error).toContain("compiler forbidden during startup");
  const graph = await build({ entryPoints: [entry], bundle: true, platform: "node", format: "esm", write: false, metafile: true });
  expect(compilerInputs(Object.keys(graph.metafile.inputs)).length).toBeGreaterThan(0);
});
