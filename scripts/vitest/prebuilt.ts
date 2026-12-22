/**
 * Proof that a focused test run's packages are built, so Vitest's global
 * setup can skip the workspace-wide build for that run without guessing.
 *
 * `pnpm run test:focused:<name>` (`scripts/vitest/focused.ts`) builds the
 * selected packages and their workspace dependencies through Nx, which may
 * restore them from its local cache. Packages outside the selection stay
 * unbuilt, so the startup check in `needs-build.ts`, which covers the whole
 * workspace, would call it stale and rebuild all of it. Instead, the entry point digests
 * each package's build inputs before Nx runs and again once it has
 * succeeded; if they differ, a file changed during the build and the run
 * stops. Otherwise it records that pre-build digest with a digest of the
 * package's `dist/`, and runs Vitest with `LIQUIDECK_TEST_PREBUILT` naming the
 * selection. The global setup checks that every recorded digest still
 * matches. Anything missing or changed fails the run loudly; nothing is
 * skipped silently and nothing is built.
 *
 * Nx does not hash files `.gitignore` hides, though `tsc` compiles them, so
 * the entry point also refuses to run when any sits under a package's `src/`
 * (`gitignoredSources`).
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

import { digest, packageInputs } from "./needs-build.ts";
import { packageDirectories } from "./package-directories.ts";

/** The variable naming the packages a focused run has proven built, comma-separated. */
export const PREBUILT_ENV = "LIQUIDECK_TEST_PREBUILT";

/** A workspace package under `packages/`: its name, directory and the workspace packages it depends on. */
export interface WorkspacePackage {
  /** The package's name, such as `@liquideck/core`. */
  readonly name: string;
  /** Its directory. */
  readonly dir: string;
  /** The names of the workspace packages it depends on (`workspace:` ranges). */
  readonly dependencies: readonly string[];
}

/** What a package's stamp records: digests of its build inputs and of its `dist/`. */
interface Stamp {
  readonly name: string;
  readonly inputs: string;
  readonly dist: string;
}

/** The packages under `packagesDir`, by name. */
export function workspacePackages(packagesDir: string): Map<string, WorkspacePackage> {
  const found = new Map<string, WorkspacePackage>();
  for (const dir of packageDirectories(packagesDir)) {
    const manifestPath = join(dir, "package.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      name: string;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
    };
    const ranges = { ...manifest.peerDependencies, ...manifest.devDependencies, ...manifest.dependencies };
    const dependencies = Object.entries(ranges)
      .filter(([, range]) => range.startsWith("workspace:"))
      .map(([name]) => name)
      .sort();
    found.set(manifest.name, { name: manifest.name, dir, dependencies });
  }
  return found;
}

/**
 * The named packages and every workspace package they depend on, directly or
 * not, in name order.
 *
 * @throws Error when a name is not a package under `packages/`.
 */
export function withDependencies(names: readonly string[], packages: ReadonlyMap<string, WorkspacePackage>): WorkspacePackage[] {
  const seen = new Map<string, WorkspacePackage>();
  const visit = (name: string): void => {
    if (seen.has(name)) return;
    const pkg = packages.get(name);
    if (pkg === undefined) throw new Error(`${name} is not a package under packages/.`);
    seen.set(name, pkg);
    pkg.dependencies.forEach(visit);
  };
  names.forEach(visit);
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** A digest of the build inputs of `pkg` as they are now. */
function inputDigest(pkg: WorkspacePackage, sharedInputs: readonly string[]): string {
  return digest(pkg.dir, packageInputs(pkg.dir, sharedInputs));
}

/** A digest of the `dist/` of `pkg` as it is now. */
function distDigest(pkg: WorkspacePackage): string {
  return digest(pkg.dir, [join(pkg.dir, "dist")]);
}

/**
 * The digest of each package's build inputs as they are now, by name. Take
 * it before the build starts and pass it to {@link writeStamps} afterwards.
 */
export function inputDigests(packages: readonly WorkspacePackage[], sharedInputs: readonly string[]): Map<string, string> {
  return new Map(packages.map((pkg) => [pkg.name, inputDigest(pkg, sharedInputs)]));
}

/** Where the stamp of `pkg` is kept under `stampDir`. */
function stampPath(stampDir: string, pkg: WorkspacePackage): string {
  return join(stampDir, `${pkg.name.replace(/^@/, "").replace("/", "__")}.json`);
}

/**
 * Record, for each of `packages`, the digest of its build inputs taken
 * before its build and a digest of its `dist/`. Call it only once their
 * build has just succeeded.
 *
 * @param stampDir - The directory the stamps are written to; created if missing.
 * @param before - Each package's input digest from {@link inputDigests}, taken before the build started.
 * @throws Error, writing no stamp, when a package's inputs changed while it was built, so its `dist/` may be older than its sources, or when it has no build.
 */
export function writeStamps(
  stampDir: string,
  packages: readonly WorkspacePackage[],
  sharedInputs: readonly string[],
  before: ReadonlyMap<string, string>,
): void {
  const changed = packages.filter((pkg) => before.get(pkg.name) !== inputDigest(pkg, sharedInputs)).map((pkg) => pkg.name);
  if (changed.length > 0) {
    throw new Error(`The sources or build configuration of ${changed.join(", ")} changed while it was built, so its build may be stale. Run the focused test again.`);
  }
  const unbuilt = packages.filter((pkg) => !existsSync(join(pkg.dir, "dist", "index.js"))).map((pkg) => pkg.name);
  if (unbuilt.length > 0) throw new Error(`${unbuilt.join(", ")} has no dist/index.js after its build.`);
  mkdirSync(stampDir, { recursive: true });
  for (const pkg of packages) {
    const stamp: Stamp = { name: pkg.name, inputs: before.get(pkg.name) ?? "", dist: distDigest(pkg) };
    writeFileSync(stampPath(stampDir, pkg), `${JSON.stringify(stamp, null, 2)}\n`);
  }
}

/**
 * The files under each package's `src/` that `.gitignore` hides, relative to
 * `root`: untracked and ignored, or tracked and matching an ignore pattern.
 * Nx leaves them out of its hash, but `tsc` compiles them, so a cached build
 * would not change when they do.
 *
 * @param root - The repository root.
 * @throws Error when git cannot list them.
 */
export function gitignoredSources(root: string, packages: readonly WorkspacePackage[]): string[] {
  const paths = packages.map((pkg) => relative(root, join(pkg.dir, "src")));
  const list = (mode: string): string[] => {
    const result = spawnSync("git", ["ls-files", mode, "--ignored", "--exclude-standard", "--", ...paths], { cwd: root, encoding: "utf8" });
    if (result.status !== 0) throw new Error(`git ls-files failed, so ignored files under src/ cannot be ruled out:\n${result.stderr}`);
    return result.stdout.split("\n").filter((line) => line !== "");
  };
  return [...new Set([...list("--others"), ...list("--cached")])].sort();
}

/**
 * Why each of `packages` cannot be trusted as built: no stamp, or inputs or
 * `dist/` that changed since it was written. Empty when all are ready.
 */
export function unready(stampDir: string, packages: readonly WorkspacePackage[], sharedInputs: readonly string[]): string[] {
  return packages.flatMap((pkg) => {
    const path = stampPath(stampDir, pkg);
    if (!existsSync(path)) return [`${pkg.name}: no record of a build by the focused entry point`];
    const recorded = JSON.parse(readFileSync(path, "utf8")) as Stamp;
    if (recorded.inputs !== inputDigest(pkg, sharedInputs)) return [`${pkg.name}: its sources or build configuration changed after it was built`];
    if (recorded.dist !== distDigest(pkg)) return [`${pkg.name}: its dist/ changed or was removed after it was built`];
    return [];
  });
}

/**
 * Check a focused run before its tests start.
 *
 * @param prebuilt - The packages named in `LIQUIDECK_TEST_PREBUILT`.
 * @param selected - The Vitest projects this run selected.
 * @throws Error when a selected project is not one of `prebuilt`, or when any of `prebuilt` or their workspace dependencies is not ready.
 */
export function assertPrebuilt(
  prebuilt: readonly string[],
  selected: readonly string[],
  packagesDir: string,
  stampDir: string,
  sharedInputs: readonly string[],
): void {
  const outside = selected.filter((name) => !prebuilt.includes(name));
  if (prebuilt.length === 0 || outside.length > 0) {
    throw new Error(
      `${PREBUILT_ENV}=${prebuilt.join(",")} does not cover the selected Vitest project(s) ${outside.join(", ")}. ` +
        `Run them through pnpm run test:focused:<name>, or unset ${PREBUILT_ENV} so the global setup builds the workspace.`,
    );
  }
  const reasons = unready(stampDir, withDependencies(prebuilt, workspacePackages(packagesDir)), sharedInputs);
  if (reasons.length > 0) {
    throw new Error(
      `${PREBUILT_ENV} says these packages are built, but they are not ready:\n  ${reasons.join("\n  ")}\n` +
        `Run pnpm run test:focused:<name> again, which builds them first, or unset ${PREBUILT_ENV} so the global setup builds the workspace.`,
    );
  }
}
