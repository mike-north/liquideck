/** A places test owns only its temporary project, for as long as it uses it. */
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { withProject } from "./project.js";

/** A temp root with an unrelated neighbor that fixture cleanup must leave alone. */
let parent = "";
beforeEach(async () => {
  parent = await mkdtemp(join(tmpdir(), "project-cleanup-test-"));
  await writeFile(join(parent, "neighbor"), "keep");
  vi.stubEnv("TMPDIR", parent);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  if (parent !== "") {
    await rm(parent, { recursive: true, force: true });
  }
});

it("removes the project when its first file write fails", async () => {
  const use = vi.fn<(dir: string) => Promise<void>>();
  // The fixture root already exists as a directory before any file is written.
  await expect(withProject({ ".": "file" }, use)).rejects.toMatchObject({ code: "EISDIR", syscall: "open" });
  expect(use).not.toHaveBeenCalled();
  expect(await readdir(parent)).toEqual(["neighbor"]);
});

it("removes an unfinished project without removing its neighbor", async () => {
  const use = vi.fn<(dir: string) => Promise<void>>();
  // The second write addresses the actual directory made by the first write.
  await expect(withProject({ "src/deck.ts": "deck", src: "file" }, use)).rejects.toMatchObject({ code: "EISDIR" });
  expect(use).not.toHaveBeenCalled();
  expect(await readdir(parent)).toEqual(["neighbor"]);
});

it("keeps files available during use and removes the project before returning the result", async () => {
  const result = await withProject({ "src/deck.ts": "deck" }, (dir) => readFile(join(dir, "src", "deck.ts"), "utf8"));
  expect(result).toBe("deck");
  expect(await readdir(parent)).toEqual(["neighbor"]);
});

it("removes a project when its operation fails and preserves the failure", async () => {
  const failure = new Error("project use failed");
  await expect(withProject({ "src/deck.ts": "deck" }, async (dir) => {
    await writeFile(join(dir, "src", "change.ts"), "change");
    throw failure;
  })).rejects.toBe(failure);
  expect(await readdir(parent)).toEqual(["neighbor"]);
});
