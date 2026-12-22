/**
 * Tests for keeping a run's code beside its results file (issue 128): the
 * run's `project/src` and `project/test` are copied to `results/code/<run>/`
 * and nothing else of the project is.
 *
 * Also holds the workspace to the claim the kept copies rest on: its lint
 * ignores them, since they hold code that does not belong to the workspace.
 */
import { link, lstat, mkdir, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { ESLint } from "eslint";
import { afterEach, describe, expect, it } from "vitest";

import { MAX_KEPT_BYTES, MAX_KEPT_FILE_BYTES, keepCode, keptCodeDir } from "./kept-code.ts";
import { runPaths } from "./run-dir.ts";
import { recordSyntheticTurn } from "./synthetic-turn.ts";

import { TemporaryDirectories } from "../vitest/temp-dirs.ts";

/** Roots made by this test file and removed at teardown. */
const temporary = new TemporaryDirectories();
afterEach(async () => { await temporary.removeAll(); });

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

/** Write files under a directory, creating the directories they sit in. */
async function write(dir: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [name, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, name)), { recursive: true });
    await writeFile(join(dir, name), text);
  }
}

/** Every file under a directory, relative to it, sorted. */
async function listed(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1))
    .sort();
}

describe("where a run's code is kept", () => {
  it("is results/code/<run>/, beside the results file", () => {
    expect(keptCodeDir("/repo/scenarios/omnifocus-counts/results/jsx-01.json")).toBe("/repo/scenarios/omnifocus-counts/results/code/jsx-01");
  });
});

describe("keeping a run's code", () => {
  it("copies project/src and project/test, and nothing else of the project", async () => {
    const dir = await temporary.make(join(tmpdir(), "kept-"));
    const paths = runPaths(join(dir, "run"));
    await write(paths.project, {
      "src/deck.tsx": "export const deck = 1;\n",
      "src/keys/count.tsx": "export const count = 2;\n",
      "test/count.test.tsx": "// test\n",
      "package.json": "{}\n",
      "pnpm-lock.yaml": "lock\n",
      "CLAUDE.md": "statement\n",
      "tsconfig.json": "{}\n",
      "node_modules/pkg/index.js": "dependency\n",
      "dist/deck.js": "build\n",
      "src/node_modules/inner/index.js": "nested dependency\n",
      "src/dist/out.js": "nested build output\n",
    });
    const results = join(dir, "scenarios", "s", "results", "jsx-01.json");
    const { dir: kept, kept: names } = await keepCode(paths, await recordSyntheticTurn(paths), results);
    expect(kept).toBe(join(dir, "scenarios", "s", "results", "code", "jsx-01"));
    expect(names).toEqual(["src", "test"]);
    expect(await listed(kept)).toEqual(["src/deck.tsx", "src/keys/count.tsx", "test/count.test.tsx"]);
    expect(await readFile(join(kept, "src", "keys", "count.tsx"), "utf8")).toBe("export const count = 2;\n");
  });

  it("replaces an earlier copy of the same run, so a rescored run keeps the code as last scored", async () => {
    const dir = await temporary.make(join(tmpdir(), "kept-"));
    const paths = runPaths(join(dir, "run"));
    const results = join(dir, "results", "r.json");
    await write(paths.project, { "src/old.tsx": "old\n", "test/t.test.tsx": "t\n" });
    await keepCode(paths, await recordSyntheticTurn(paths), results);
    await rmAndWrite(paths.project, { "src/new.tsx": "new\n" });
    const { kept } = await keepCode(paths, await recordSyntheticTurn(paths), results);
    expect(await listed(keptCodeDir(results))).toEqual(["src/new.tsx"]);
    expect(kept).toEqual(["src"]);
  });

  it("keeps no symbolic link, to a file outside the project or to a directory, and follows none, since kept code is pushed (seal review 4)", async () => {
    const dir = await temporary.make(join(tmpdir(), "kept-"));
    const paths = runPaths(join(dir, "run"));
    await write(dir, { "outside/sentinel.txt": "SENTINEL-OUTSIDE\n" });
    await write(paths.project, { "src/deck.tsx": "export const deck = 1;\n", "test/t.test.tsx": "t\n" });
    await symlink(join(dir, "outside", "sentinel.txt"), join(paths.project, "src", "linked.ts"));
    await symlink(join(dir, "outside"), join(paths.project, "src", "linked-dir"));
    const results = join(dir, "results", "r.json");
    const { leftOut } = await keepCode(paths, await recordSyntheticTurn(paths), results);
    expect(await listed(keptCodeDir(results))).toEqual(["src/deck.tsx", "test/t.test.tsx"]);
    await expect(lstat(join(keptCodeDir(results), "src", "linked.ts"))).rejects.toThrow(/ENOENT/);
    await expect(lstat(join(keptCodeDir(results), "src", "linked-dir"))).rejects.toThrow(/ENOENT/);
    expect(leftOut).toEqual([
      { path: "src/linked-dir", why: "a symbolic link, not followed" },
      { path: "src/linked.ts", why: "a symbolic link, not followed" },
    ]);
  });

  it("keeps no file with another link, whose contents could be a file's outside the project (seal review 4)", async () => {
    const dir = await temporary.make(join(tmpdir(), "kept-"));
    const paths = runPaths(join(dir, "run"));
    await write(dir, { "outside/sentinel.txt": "SENTINEL-OUTSIDE\n" });
    await write(paths.project, { "src/deck.tsx": "export const deck = 1;\n" });
    await link(join(dir, "outside", "sentinel.txt"), join(paths.project, "src", "hard.ts"));
    const results = join(dir, "results", "r.json");
    const { leftOut } = await keepCode(paths, await recordSyntheticTurn(paths), results);
    expect(await listed(keptCodeDir(results))).toEqual(["src/deck.tsx"]);
    expect(leftOut).toEqual([{ path: "src/hard.ts", why: "a file with 2 links, whose contents are another path's too" }]);
  });

  it("leaves out a file over the limit of one file, and those that would take the copy over its limit, naming each", async () => {
    const dir = await temporary.make(join(tmpdir(), "kept-"));
    const paths = runPaths(join(dir, "run"));
    const big = "x".repeat(MAX_KEPT_FILE_BYTES + 1);
    const most = "y".repeat(MAX_KEPT_FILE_BYTES);
    // Eight files at the limit of one fill the copy's limit; the ninth is over it.
    const files: Record<string, string> = { "src/big.ts": big };
    for (let index = 1; index <= 9; index++) {
      files[`test/part-${String(index)}.ts`] = most;
    }
    await write(paths.project, files);
    expect(MAX_KEPT_BYTES).toBe(8 * MAX_KEPT_FILE_BYTES);
    const results = join(dir, "results", "r.json");
    const { leftOut } = await keepCode(paths, await recordSyntheticTurn(paths), results);
    const kept = await listed(keptCodeDir(results));
    expect(kept.filter((file) => file.startsWith("test/"))).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map((index) => `test/part-${String(index)}.ts`));
    expect(kept).not.toContain("src/big.ts");
    expect(leftOut).toEqual([
      { path: "src/big.ts", why: `${String(MAX_KEPT_FILE_BYTES + 1)} bytes, over the ${String(MAX_KEPT_FILE_BYTES)} kept of one file` },
      { path: "test/part-9.ts", why: `${String(MAX_KEPT_FILE_BYTES)} bytes, which would take the kept code over ${String(MAX_KEPT_BYTES)}` },
    ]);
  });

  it("refuses a project with neither directory, since there is no code to keep", async () => {
    const dir = await temporary.make(join(tmpdir(), "kept-"));
    const paths = runPaths(join(dir, "run"));
    await write(paths.project, { "package.json": "{}\n" });
    await expect(keepCode(paths, await recordSyntheticTurn(paths), join(dir, "results", "r.json"))).rejects.toThrow("no code to keep");
  });
});

/** Replace a project's `src` and `test` with the given files. */
async function rmAndWrite(project: string, files: Readonly<Record<string, string>>): Promise<void> {
  const { rm } = await import("node:fs/promises");
  await rm(join(project, "src"), { recursive: true, force: true });
  await rm(join(project, "test"), { recursive: true, force: true });
  await write(project, files);
}

describe("the workspace's view of kept code", () => {
  it("lints none of it", async () => {
    const eslint = new ESLint({ cwd: ROOT });
    expect(await eslint.isPathIgnored(join(ROOT, "scenarios/omnifocus-counts/results/code/jsx-01/src/deck.tsx"))).toBe(true);
    expect(await eslint.isPathIgnored(join(ROOT, "scenarios/omnifocus-counts/results/code/jsx-01/test/count.test.tsx"))).toBe(true);
  });

  it("still lints the workspace's own scripts", async () => {
    const eslint = new ESLint({ cwd: ROOT });
    expect(await eslint.isPathIgnored(join(ROOT, "scripts/evals/kept-code.ts"))).toBe(false);
  });
});
