/**
 * Build the instrumented acceptance-deck plugin for the run after PR #170,
 * from the build worktree's sources, without writing anything there.
 *
 * Usage: `node experiments/08-device-checks/build-170.ts <build-worktree> <profile-name>`
 *
 * 1. Packs `fixtures/acceptance-deck` with the build worktree's real
 *    `liquideck-plugin pack` into `out/pr170/packer/`. That writes the
 *    staged `.sdPlugin` folder (manifest declaring the profile, the profile
 *    in `profiles/`) and the `.streamDeckPlugin` it zips from it.
 * 2. Copies the stage to `out/pr170/instrumented/` and replaces only
 *    `bin/*.js`: `plugin-entry-170.ts` and the same deck, bundled with the
 *    packer's own esbuild settings and one copy of core.
 * 3. Zips that folder with the packer's own `zipStage` into
 *    `out/pr170/instrumented/com.liquideck.plugin.streamDeckPlugin`.
 * 4. Writes `evidence/pr170-checksums.txt`: the SHA-256 of every file
 *    outside `bin/` in the packer's zip and in the instrumented zip, read
 *    back out of each zip, and fails if any of them differ.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const [worktreeArg, profileName] = process.argv.slice(2);
if (worktreeArg === undefined || profileName === undefined) {
  console.error("Usage: node build-170.ts <build-worktree> <profile-name>");
  process.exit(2);
}
const worktree = resolve(worktreeArg);
const pluginPkg = join(worktree, "packages", "plugin");
const pluginSrc = join(pluginPkg, "src");
const require = createRequire(join(pluginPkg, "package.json"));
const { build } = (await import(pathToFileURL(require.resolve("esbuild")).href)) as typeof import("esbuild");
const { REQUIRE_SHIM, zipStage } = (await import(pathToFileURL(join(pluginPkg, "dist", "pack", "stage.js")).href)) as {
  REQUIRE_SHIM: string;
  zipStage: (stage: { dir: string; version: string }, outDir: string) => Promise<string>;
};
const { unzipSync } = (await import(pathToFileURL(require.resolve("fflate")).href)) as typeof import("fflate");

const deckDir = join(worktree, "fixtures", "acceptance-deck");
const deckModule = join(deckDir, "src", "deck.ts");
const root = join(here, "out", "pr170");
const packerOut = join(root, "packer");
const instrumentedOut = join(root, "instrumented");
const stageName = "com.liquideck.plugin.sdPlugin";
rmSync(root, { recursive: true, force: true });

// 1. The real pack.
execFileSync(process.execPath, [join(pluginPkg, "dist", "cli.js"), "pack", deckModule, "--out", packerOut, "--name", profileName], { cwd: deckDir, stdio: "inherit" });

// 2. The instrumented bin/.
const stage = join(instrumentedOut, stageName);
cpSync(join(packerOut, stageName), stage, { recursive: true });
const bin = join(stage, "bin");
for (const file of readdirSync(bin)) if (file.endsWith(".js")) rmSync(join(bin, file));
const srcDeckDir = dirname(deckModule);
await build({
  entryPoints: [
    { in: join(here, "plugin-entry-170.ts"), out: "plugin" },
    { in: deckModule, out: "deck" },
  ],
  outdir: bin,
  bundle: true,
  splitting: true,
  platform: "node",
  format: "esm",
  target: "node24",
  jsx: "automatic",
  jsxImportSource: "@liquideck/core",
  banner: { js: REQUIRE_SHIM },
  legalComments: "none",
  logLevel: "warning",
  define: { __DEVCHECKS_DIR__: JSON.stringify(here) },
  plugins: [
    {
      name: "one-core-and-plugin-sources",
      setup(b) {
        b.onResolve({ filter: /^@liquideck-plugin\// }, (args) => ({ path: join(pluginSrc, args.path.slice("@liquideck-plugin/".length)) }));
        b.onResolve({ filter: /^@liquideck\/core(\/.*)?$/ }, (args) => (args.resolveDir === srcDeckDir ? undefined : b.resolve(args.path, { resolveDir: srcDeckDir, kind: args.kind })));
        b.onResolve({ filter: /^@elgato\/streamdeck$/ }, (args) => (args.resolveDir === pluginSrc ? undefined : b.resolve(args.path, { resolveDir: pluginSrc, kind: args.kind })));
      },
    },
  ],
});

// 3. The packer's own zip.
const manifest = JSON.parse(readFileSync(join(stage, "manifest.json"), "utf8")) as { Version: string };
const instrumentedZip = await zipStage({ dir: stage, version: manifest.Version }, instrumentedOut);

// 4. Everything outside bin/ must be byte-identical, as read back from each zip.
const sums = (zip: string) => {
  const entries = unzipSync(new Uint8Array(readFileSync(zip)));
  const out = new Map<string, string>();
  for (const [path, bytes] of Object.entries(entries)) out.set(path, createHash("sha256").update(bytes).digest("hex"));
  return out;
};
const packerZip = join(packerOut, "com.liquideck.plugin.streamDeckPlugin");
const a = sums(packerZip);
const b = sums(instrumentedZip);
const isBin = (path: string) => path.startsWith(`${stageName}/bin/`);
const paths = [...new Set([...a.keys(), ...b.keys()])].sort();
const lines = [`# SHA-256 of every file in the two .streamDeckPlugin zips, read back out of each zip.`, `# packer: ${packerZip.slice(here.length + 1)}`, `# instrumented: ${instrumentedZip.slice(here.length + 1)}`, ""];
let mismatches = 0;
for (const path of paths) {
  const x = a.get(path) ?? "(absent)";
  const y = b.get(path) ?? "(absent)";
  const verdict = isBin(path) ? "bin (replaced on purpose)" : x === y ? "identical" : "DIFFERENT";
  if (!isBin(path) && x !== y) mismatches += 1;
  lines.push(`${verdict.padEnd(26)} ${path}\n  packer       ${x}\n  instrumented ${y}`);
}
lines.push("", mismatches === 0 ? "Every file outside bin/ is byte-identical." : `${String(mismatches)} file(s) outside bin/ differ.`);
writeFileSync(join(here, "evidence", "pr170-checksums.txt"), `${lines.join("\n")}\n`);
console.log(lines.join("\n"));
if (mismatches > 0) process.exit(1);
console.log(`Instrumented plugin: ${instrumentedZip}`);
