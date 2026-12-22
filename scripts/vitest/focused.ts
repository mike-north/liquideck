/**
 * Command-line entry point for `pnpm run test:focused:<name>`: one package's
 * tests, against a build Nx made or restored from its local cache.
 *
 * `node scripts/vitest/focused.ts <package>... [vitest arguments]` first runs
 * `nx run-many -t build` for the named packages, which builds their workspace
 * dependencies too and replays any build whose inputs it has seen before. It
 * then records that those packages are built (`prebuilt.ts`) and runs
 * `vitest run --project <package>...` with `LIQUIDECK_TEST_PREBUILT` naming
 * them, so Vitest's global setup checks that record instead of building the
 * whole workspace. Arguments that are not package names go to Vitest, such as
 * a test file filter or `--maxWorkers=2`; options that would choose other
 * projects or another configuration (`--project`, `--root`, `--config`) are
 * refused. So is a run where `.gitignore` hides a file under a package's
 * `src/`, which Nx would not hash, and one whose sources change while Nx
 * builds them.
 *
 * Nx and Vitest run one after the other, never one inside the other. This is
 * a pilot for `@liquideck/core` and `@liquideck/plugin`; any other package,
 * and anything this path does not cover, is tested with `pnpm test` or
 * `pnpm run check` (see `docs/process.md`).
 */

import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { BUILD_LOCK, BUILD_RECORD, focusedBuild, PACKAGES, PREBUILT_STAMPS, ROOT, SHARED_INPUTS } from "./ensure-built.ts";
import { gitignoredSources, inputDigests, PREBUILT_ENV, withDependencies, workspacePackages, writeStamps } from "./prebuilt.ts";

/** The packages the pilot covers: their builds, and their dependencies' builds, are cached by Nx. */
const PILOT = new Set(["@liquideck/core", "@liquideck/plugin"]);

/** Vitest options that would change which projects or which configuration run, and so escape the check this run makes. */
const REFUSED_OPTIONS = ["--project", "--root", "-r", "--config", "-c"];

/** Print `message` and exit with status 2: the command was used wrongly. */
function refuse(message: string): never {
  console.error(message);
  process.exit(2);
}

/** Run `pnpm <args>` at the root with `env` added, throwing if it fails. */
function run(args: readonly string[], env: Record<string, string> = {}): void {
  const base = Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== PREBUILT_ENV));
  const result = spawnSync("pnpm", args, { cwd: ROOT, stdio: "inherit", env: { ...base, ...env } });
  if (result.error !== undefined) throw result.error;
  if (result.status !== 0) throw new Error(`pnpm ${args.join(" ")} failed (exit ${String(result.status)}).`);
}

const args = process.argv.slice(2).filter((arg) => arg !== "--");
const packages = workspacePackages(PACKAGES);
const selected = args.filter((arg) => packages.has(arg));
const vitestArgs = args.filter((arg) => !packages.has(arg));
const outside = selected.filter((name) => !PILOT.has(name));
if (selected.length === 0 || outside.length > 0) {
  const notInPilot = outside.length > 0 ? `${outside.join(", ")} is not in the Nx pilot; ` : "";
  refuse(`Name one or more of ${[...PILOT].join(", ")}. ${notInPilot}test other packages with pnpm test or pnpm run check.`);
}
const widening = vitestArgs.filter((arg) => REFUSED_OPTIONS.some((option) => arg === option || arg.startsWith(`${option}=`)));
if (widening.length > 0) {
  refuse(`${widening.join(", ")}: the focused run chooses the Vitest project and configuration itself. Name the package instead, or use pnpm test.`);
}

const closure = withDependencies(selected, packages);
const hidden = gitignoredSources(ROOT, closure);
if (hidden.length > 0) {
  refuse(
    `.gitignore hides these files under src/, so Nx would not see a change to them, though tsc compiles them:\n  ${hidden.join("\n  ")}\n` +
      "Rename or remove them, or use pnpm run check.",
  );
}
try {
  await focusedBuild(BUILD_LOCK, BUILD_RECORD, async (holder) => {
    const before = inputDigests(closure, SHARED_INPUTS);
    // Clear each selected package's output first, so no obsolete file can survive
    // whether or not a target's own command clears it.
    for (const pkg of closure) rmSync(join(pkg.dir, "dist"), { recursive: true, force: true });
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== PREBUILT_ENV));
    await holder.run("pnpm", ["exec", "nx", "run-many", "--targets=build", `--projects=${selected.join(",")}`, "--output-style=static"], { cwd: ROOT, env });
    writeStamps(PREBUILT_STAMPS, closure, SHARED_INPUTS, before);
  });
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
run(["exec", "vitest", "run", ...selected.flatMap((name) => ["--project", name]), ...vitestArgs], {
  [PREBUILT_ENV]: selected.join(","),
});
