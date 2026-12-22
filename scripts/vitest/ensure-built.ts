/**
 * Vitest global setup: the workspace's packages are built before any test runs.
 *
 * Some tests run a package the way a consumer does, from its `exports` and
 * `bin` at `dist/`: the command-line tools as subprocesses, the pack command
 * resolving `@liquideck/core` through Node, the simulator serving its compiled
 * page, an eval installing packed tarballs. They can only run against a build.
 * This setup makes that build part of `pnpm test`, so a fresh checkout needs
 * no separate step and startup can detect output older than its source.
 *
 * It builds with the workspace's own `build` script when the recorded input
 * inventory or required outputs no longer match. Both full-workspace build
 * paths validate the inputs again before recording completion. Startup checks
 * and builds share a lock with focused builds.
 *
 * The workspace check holds that lock across its build and parallel readers.
 * Its Vitest child shares that acquisition and uses the completed build,
 * since rebuilding here would invalidate the sibling checks' inputs.
 *
 * A focused run (`pnpm run test:focused:<name>`, see `prebuilt.ts`) has
 * already built its packages through Nx and sets `LIQUIDECK_TEST_PREBUILT`.
 * Then this setup builds nothing: it checks that the run selected only those
 * packages' projects and that they and their workspace dependencies are
 * exactly as that build left them, and fails the run when they are not.
 */

import { mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { TestProject } from "vitest/node";

import { acquireLock, assertSharedLock, releaseAfterError, withLock, type BuildLock } from "./build-lock.ts";
import { buildInventory, needsBuild, writeBuildRecord } from "./needs-build.ts";
import { packageDirectories } from "./package-directories.ts";
import { assertPrebuilt, PREBUILT_ENV } from "./prebuilt.ts";

/** The repository root. */
export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/** The directory holding the packages that are built. */
export const PACKAGES = join(ROOT, "packages");

/** Files shared by every package's build, which a package's own inputs do not cover. */
export const SHARED_INPUTS = [join(ROOT, "tsconfig.base.json"), join(ROOT, "api-extractor.base.json"), join(ROOT, "pnpm-lock.yaml"), join(ROOT, "pnpm-workspace.yaml")];

/** Scratch space the workspace's tools write into; the lock lives here. */
const TEMP = join(ROOT, "temp");

/** Where a focused run records the packages it built (see `prebuilt.ts`). */
export const PREBUILT_STAMPS = join(TEMP, "prebuilt");

/** The lock and completion record shared by test build entry points. */
export const BUILD_LOCK = join(TEMP, "test-build.lock");
export const BUILD_RECORD = join(TEMP, "test-build.complete.json");

/** The checkout lock acquisition protecting an already built workspace check. */
export const CHECK_BUILD_ENV = "LIQUIDECK_CHECK_BUILD_LOCK";

/** Invalidate the workspace record while a focused build owns the same output. */
export async function focusedBuild<T>(lock: string, record: string, build: (holder: BuildLock) => T | Promise<T>): Promise<T> {
  mkdirSync(dirname(lock), { recursive: true });
  return await withLock(lock, async (holder) => {
    rmSync(record, { force: true });
    return await build(holder);
  });
}

/** Keep a prepared build protected until the returned teardown is called. */
export async function prepareTestRun(lock: string, prepare: (holder: BuildLock) => void | Promise<void>): Promise<() => void> {
  mkdirSync(dirname(lock), { recursive: true });
  const holder = await acquireLock(lock);
  try {
    await prepare(holder);
    return () => { holder.release(); };
  } catch (error) {
    releaseAfterError(holder, error);
  }
}

/** Replace output under the lock and record it only after validating the build's inputs and outputs. */
async function rebuild(
  packagesDir: string, sharedInputs: readonly string[], record: string, build: () => void | Promise<void>,
): Promise<void> {
  rmSync(record, { force: true });
  const before = buildInventory(packagesDir, sharedInputs);
  for (const dir of packageDirectories(packagesDir)) {
    rmSync(join(dir, "dist"), { recursive: true, force: true });
  }
  await build();
  writeBuildRecord(packagesDir, sharedInputs, record, before);
}

/** Run the ordinary workspace build under checkout ownership. */
async function runBuild(holder: BuildLock): Promise<void> {
  await holder.run("pnpm", ["run", "build"], { cwd: ROOT });
}

/** Rebuild and record the workspace while the gate holds the checkout lock. */
export async function buildWorkspace(build: () => Promise<void>): Promise<void> {
  await rebuild(PACKAGES, SHARED_INPUTS, BUILD_RECORD, build);
}

/** Preserve a successful build while its inputs and required outputs still match. */
async function buildIfNeeded(
  packagesDir: string, sharedInputs: readonly string[], record: string, holder: BuildLock, build: (holder: BuildLock) => void | Promise<void>,
): Promise<void> {
  if (needsBuild(packagesDir, sharedInputs, record)) {
    await rebuild(packagesDir, sharedInputs, record, () => build(holder));
  }
}

/**
 * Ensure a workspace build is complete, using a caller-provided build action.
 * The action and completion record are protected by the same lock.
 */
export async function ensureBuilt(
  packagesDir: string, sharedInputs: readonly string[], lock: string, record: string, build: (holder: BuildLock) => void | Promise<void>,
): Promise<void> {
  mkdirSync(dirname(lock), { recursive: true });
  await withLock(lock, async (holder) => { await buildIfNeeded(packagesDir, sharedInputs, record, holder, build); });
}

/**
 * Build the workspace if any package needs it, or, in a focused run, prove
 * that the packages it named are built.
 *
 * @param project - The root project; its Vitest instance lists the projects this run selected.
 * @throws Error when the build fails, so no test runs against a partial build, or when a focused run's packages are not ready.
 */
export default async function setup(project: TestProject): Promise<(() => void) | undefined> {
  const checkBuild = process.env[CHECK_BUILD_ENV];
  if (checkBuild !== undefined) {
    assertSharedLock(BUILD_LOCK, checkBuild);
    return;
  }
  const prebuilt = process.env[PREBUILT_ENV];
  return await prepareTestRun(BUILD_LOCK, async (holder) => {
    if (prebuilt !== undefined) {
      const names = prebuilt.split(",").map((name) => name.trim()).filter((name) => name !== "");
      const selected = project.vitest.projects.map((each) => each.name);
      try {
        assertPrebuilt(names, selected, PACKAGES, PREBUILT_STAMPS, SHARED_INPUTS);
      } catch (error) {
        // Vitest may fail to source-map setup errors, so print the reason first.
        console.error(`\n${(error as Error).message}\n`);
        throw error;
      }
      return;
    }
    await buildIfNeeded(PACKAGES, SHARED_INPUTS, BUILD_RECORD, holder, runBuild);
  });
}
