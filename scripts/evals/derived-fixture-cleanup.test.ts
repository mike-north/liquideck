/** Derived fixtures own the base until they can return it to their callers. */
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";

const fault = vi.hoisted(() => ({ reads: 0 }));
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return {
    ...fs,
    readFile: async (...args: Parameters<typeof fs.readFile>) => {
      if (typeof args[0] === "string" && args[0].endsWith("observer-mapping.json") && ++fault.reads === 2) throw new Error("mapping read failed");
      return fs.readFile(...args);
    },
  };
});
import { expressivenessFixture } from "./whole-deck-expressiveness-fixture.ts";
import { optionalFieldFixture } from "./whole-deck-shorthand-optional-fixture.ts";

let parent: string | undefined;
afterEach(async () => {
  vi.unstubAllEnvs();
  if (parent !== undefined) await rm(parent, { recursive: true, force: true });
});

it.each([
  ["expressiveness", () => expressivenessFixture("default")],
  ["optional fields", () => optionalFieldFixture()],
])("removes the unfinished %s fixture without touching a neighbor", async (_name, create) => {
  parent = await mkdtemp(join(tmpdir(), "derived-fixture-test-"));
  await writeFile(join(parent, "neighbor"), "keep");
  fault.reads = 0;
  vi.stubEnv("TMPDIR", parent);
  await expect(create()).rejects.toThrow("mapping read failed");
  expect(await readdir(parent)).toEqual(["neighbor"]);
});
