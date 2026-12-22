/** A fixture that cannot be handed to a caller still owns its temporary root. */
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, it, vi } from "vitest";

vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return { ...fs, cp: vi.fn().mockRejectedValue(new Error("copy failed")) };
});

import { createWholeDeckFixture } from "./whole-deck-fixture.ts";

let parent: string | undefined;
afterEach(async () => {
  vi.unstubAllEnvs();
  if (parent !== undefined) await rm(parent, { recursive: true, force: true });
});

it("removes the unfinished fixture without touching a neighboring file when setup fails", async () => {
  parent = await mkdtemp(join(tmpdir(), "fixture-setup-test-"));
  await writeFile(join(parent, "neighbor"), "untouched");
  vi.stubEnv("TMPDIR", parent);
  await expect(createWholeDeckFixture()).rejects.toThrow("copy failed");
  expect(await readdir(parent)).toEqual(["neighbor"]);
});
