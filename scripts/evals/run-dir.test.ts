/**
 * Run identity across filesystem aliases. The install and later tools must
 * use one home and store even when the caller enters through a symlink.
 * Only local sentinel dependencies are installed; no model is called.
 */
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

import { agentSessionEnv, readerArgs } from "./claude.ts";
import { pnpm, runPaths } from "./run-dir.ts";
import { toolchainEnv } from "./toolchain.ts";

/** Fixtures stay inside this checkout, outside the concurrent lint traversal. */
const TEMP = fileURLToPath(new URL("../../temp/", import.meta.url));

/** Session plumbing needs a credential name; no session starts or real credential is inherited. */
const SESSION_ENV = { PATH: process.env["PATH"], ANTHROPIC_API_KEY: "sentinel-not-a-key" };

it("allows the first package add after an install through a symlink, with the same paths for every turn and scorer", async () => {
  await mkdir(TEMP, { recursive: true });
  const scratch = await mkdtemp(join(TEMP, "run-alias-"));
  try {
    const physical = join(scratch, "physical");
    const alias = join(scratch, "alias");
    await mkdir(physical);
    await symlink(physical, alias, "dir");
    // Prepare may receive a run under several directories that do not exist yet.
    const prepared = runPaths(join(alias, "runs", "run"));
    await mkdir(prepared.project, { recursive: true });
    await mkdir(prepared.agentHome);
    for (const name of ["first", "second"]) {
      const dir = join(prepared.dir, name);
      await mkdir(dir);
      await writeFile(join(dir, "package.json"), JSON.stringify({ name, version: "1.0.0" }));
    }
    await writeFile(join(prepared.project, "package.json"), JSON.stringify({ name: "sentinel-project", private: true, dependencies: { first: "file:../first" } }));
    const installed = await pnpm(prepared.project, ["install", "--offline"], toolchainEnv(prepared.agentHome, SESSION_ENV));
    expect(installed.ok, installed.output).toBe(true);

    // A turn's working directory is resolved by the OS, as on macOS /var.
    const turn = runPaths(await realpath(prepared.dir));
    const added = await pnpm(turn.project, ["add", "../second", "--offline"], agentSessionEnv(turn, SESSION_ENV));
    expect(added.ok, added.output).toBe(true);
    const manifest = JSON.parse(await readFile(join(turn.project, "package.json"), "utf8")) as { dependencies: Record<string, string> };
    expect(manifest.dependencies).toHaveProperty("second");

    // The scorer accepts the original spelling too; its reader and resumed
    // agent must inherit exactly the identity used for the initial install.
    const scored = runPaths(join(alias, "runs", "run"));
    expect(prepared.dir).toBe(await realpath(prepared.dir));
    expect(turn).toEqual(prepared);
    expect(scored).toEqual(prepared);
    expect(agentSessionEnv(turn, SESSION_ENV)["HOME"]).toBe(prepared.agentHome);
    expect(readerArgs(scored, "sentinel-model", {})).toEqual(readerArgs(prepared, "sentinel-model", {}));
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}, 60_000);
