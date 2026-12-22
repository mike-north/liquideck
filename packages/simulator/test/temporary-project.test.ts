/** A simulator test owns its project even when setup or an assertion fails. */
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { withTemporaryProject } from "./temporary-project.js";

let parent: string | undefined;
afterEach(async () => {
  vi.unstubAllEnvs();
  if (parent !== undefined) await rm(parent, { recursive: true, force: true });
});

it("removes a project when its operation fails, leaving neighboring files alone", async () => {
  parent = await mkdtemp(join(tmpdir(), "simulator-ownership-test-"));
  await writeFile(join(parent, "neighbor"), "keep");
  vi.stubEnv("TMPDIR", parent);
  await expect(withTemporaryProject(async (project) => {
    await writeFile(join(project, "deck.ts"), "deck");
    throw new Error("setup failed");
  })).rejects.toThrow("setup failed");
  expect(await readdir(parent)).toEqual(["neighbor"]);
});
