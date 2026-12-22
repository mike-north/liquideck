/** The command check accounts for files left in its own temporary root. */
import { spawnSync } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";

const parents: string[] = [];
afterEach(async () => { await Promise.all(parents.splice(0).map((path) => rm(path, { recursive: true, force: true }))); });

/** Run the check with a parent whose contents the test owns. */
async function run(source: string) {
  const parent = await mkdtemp(join(tmpdir(), "temp-check-test-"));
  parents.push(parent);
  const result = spawnSync(process.execPath, ["scripts/temp-check/check.ts", process.execPath, "-e", source], {
    encoding: "utf8", env: { ...process.env, TMPDIR: parent },
  });
  return { result, parent };
}

it.each(["jiti", "node-compile-cache", "syncpack"])("accepts the %s tool cache and removes its own root", async (name) => {
  const { result, parent } = await run(`require("fs").mkdirSync(require("path").join(process.env.TMPDIR, ${JSON.stringify(name)}))`);
  expect(result.status).toBe(0);
  expect(await readdir(parent)).toEqual([]);
});

it("fails and identifies a remaining entry, even if the command succeeded", async () => {
  const { result, parent } = await run('require("fs").mkdirSync(require("path").join(process.env.TMPDIR, "liquideck-example"))');
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain("liquideck-example");
  expect(await readdir(parent)).toEqual([]);
});

it("preserves a failing command's status when no entries remain", async () => {
  const { result } = await run("process.exit(7)");
  expect(result.status).toBe(7);
});
