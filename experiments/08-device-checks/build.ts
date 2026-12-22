/**
 * Build the device-check plugin for one deck, into the folder that is linked
 * into the Stream Deck app.
 *
 * Usage: `node experiments/08-device-checks/build.ts <devchecks|acceptance> [--declare-profile]`
 *
 * 1. Packs the deck with the real `liquideck-plugin pack` command, so the
 *    manifest, slice layout, images and the `.streamDeckProfile` (with each
 *    action's `Settings.page`) are exactly what a user gets.
 * 2. Rebuilds the stage's `bin/` from the instrumented entry
 *    (`plugin-entry.ts`) and the same deck, with the packer's own esbuild
 *    settings and one copy of core. Two expressions are patched so the
 *    control file can raise the frame tick and the moving-tree cap for the
 *    budget ramp; with neither set in `control.json` they keep their stock
 *    values (`FRAME_MS`, `MOVING_PER_FRAME`).
 * 3. With `--declare-profile`, adds the generated profile to the manifest's
 *    `Profiles` (+ XL, not auto-installed, no auto-switch) and copies it into
 *    the plugin folder, which is what `switchToProfile` requires.
 * 4. Syncs the stage into `out/link/com.liquideck.plugin.sdPlugin`, the
 *    folder `streamdeck link` points at, keeping its `logs/`.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "..", "..");
const pluginPkg = join(repo, "packages", "plugin");
const require = createRequire(join(pluginPkg, "package.json"));
const { build } = (await import(pathToFileURL(require.resolve("esbuild")).href)) as typeof import("esbuild");
const { REQUIRE_SHIM } = (await import(pathToFileURL(join(pluginPkg, "dist", "pack", "stage.js")).href)) as { REQUIRE_SHIM: string };

const which = process.argv[2];
const declare = process.argv.includes("--declare-profile");
const decks = {
  devchecks: { cwd: here, module: join(here, "deck", "devchecks.tsx"), name: "devchecks" },
  acceptance: { cwd: join(repo, "fixtures", "acceptance-deck"), module: join(repo, "fixtures", "acceptance-deck", "src", "deck.ts"), name: "acceptance-deck" },
} as const;
if (which !== "devchecks" && which !== "acceptance") {
  console.error("Usage: node build.ts <devchecks|acceptance> [--declare-profile]");
  process.exit(2);
}
const deck = decks[which];

// 1. The real pack.
const packOut = join(here, "out", `pack-${which}`);
rmSync(packOut, { recursive: true, force: true });
execFileSync(process.execPath, [join(pluginPkg, "dist", "cli.js"), "pack", deck.module, "--out", packOut, "--name", deck.name], { cwd: deck.cwd, stdio: "inherit" });
const stage = join(packOut, "com.liquideck.plugin.sdPlugin");
const profileFile = join(packOut, `${deck.name}.streamDeckProfile`);

// 2. The instrumented bin/.
const bin = join(stage, "bin");
for (const file of readdirSync(bin)) if (file.endsWith(".js")) rmSync(join(bin, file));
const deckDir = dirname(deck.module);
const patches: readonly { readonly file: RegExp; readonly from: string; readonly to: string }[] = [
  { file: /packages\/plugin\/src\/surface\.ts$/, from: "frame.moving ? now() + FRAME_MS", to: "frame.moving ? now() + (globalThis.__ldFrameMs ?? FRAME_MS)" },
  { file: /packages\/core\/dist\/runtime\.js$/, from: "moving.length > MOVING_PER_FRAME", to: "moving.length > (globalThis.__ldMovingCap ?? MOVING_PER_FRAME)" },
];
const applied = new Set<string>();
await build({
  entryPoints: [
    { in: join(here, "plugin-entry.ts"), out: "plugin" },
    { in: deck.module, out: "deck" },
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
      name: "one-core",
      setup(b) {
        b.onResolve({ filter: /^@liquideck\/core(\/.*)?$/ }, (args) => (args.resolveDir === deckDir ? undefined : b.resolve(args.path, { resolveDir: deckDir, kind: args.kind })));
        // The entry lives outside the plugin package; the SDK is the plugin package's own copy, as in production.
        b.onResolve({ filter: /^@elgato\/streamdeck$/ }, (args) => (args.resolveDir === join(pluginPkg, "src") ? undefined : b.resolve(args.path, { resolveDir: join(pluginPkg, "src"), kind: args.kind })));
      },
    },
    {
      name: "budget-knobs",
      setup(b) {
        b.onLoad({ filter: /(surface\.ts|runtime\.js)$/ }, (args) => {
          const patch = patches.find((each) => each.file.test(args.path));
          if (patch === undefined) return undefined;
          const source = readFileSync(args.path, "utf8");
          if (!source.includes(patch.from)) throw new Error(`Patch target not found in ${args.path}`);
          applied.add(args.path);
          return { contents: source.replace(patch.from, patch.to), loader: args.path.endsWith(".ts") ? "ts" : "js" };
        });
      },
    },
  ],
});
if (applied.size !== patches.length) throw new Error(`Only ${String(applied.size)} of ${String(patches.length)} patches applied: ${[...applied].join(", ")}`);

// 3. A declared profile, for switchToProfile.
if (declare) {
  const manifestPath = join(stage, "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
  mkdirSync(join(stage, "profiles"), { recursive: true });
  copyFileSync(profileFile, join(stage, "profiles", `${deck.name}.streamDeckProfile`));
  manifest.Profiles = [{ Name: `profiles/${deck.name}`, DeviceType: 13, AutoInstall: false, DontAutoSwitchWhenInstalled: true }];
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
}

// 4. Into the linked folder.
const linked = join(here, "out", "link", "com.liquideck.plugin.sdPlugin");
mkdirSync(linked, { recursive: true });
execFileSync("rsync", ["-a", "--delete", "--exclude", "logs/", `${stage}/`, `${linked}/`], { stdio: "inherit" });
console.log(`Built ${which}${declare ? " with a declared profile" : ""} into ${linked}`);
console.log(`Profile: ${profileFile}`);
