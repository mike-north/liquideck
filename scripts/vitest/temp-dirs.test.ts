/** Temporary test roots are owned individually, including across setup failures. */
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, it } from "vitest";

import { TemporaryDirectories } from "./temp-dirs.ts";

let parent: string | undefined;
afterEach(async () => {
  if (parent !== undefined) await rm(parent, { recursive: true, force: true });
});

it("removes only its asynchronous and synchronous roots", async () => {
  parent = await mkdtemp(join(tmpdir(), "temp-ownership-test-"));
  const neighbor = join(parent, "neighbor");
  await writeFile(neighbor, "neighbor");
  const dirs = new TemporaryDirectories();
  const first = await dirs.make(join(parent, "async-"));
  const second = dirs.makeSync(join(parent, "sync-"));
  await dirs.removeAll();
  await expect(access(first)).rejects.toMatchObject({ code: "ENOENT" });
  await expect(access(second)).rejects.toMatchObject({ code: "ENOENT" });
  await expect(access(neighbor)).resolves.toBeUndefined();
});

it("claims a named root exclusively and leaves an existing root untouched", async () => {
  parent = await mkdtemp(join(tmpdir(), "temp-claim-test-"));
  const claimed = join(parent, "claimed");
  const existing = join(parent, "existing");
  const { mkdir } = await import("node:fs/promises");
  await mkdir(existing);
  await writeFile(join(existing, "neighbor"), "untouched");
  const dirs = new TemporaryDirectories();
  await dirs.reserve(claimed);
  await expect(dirs.reserve(existing)).rejects.toMatchObject({ code: "EEXIST" });
  await dirs.removeAll();
  await expect(access(claimed)).rejects.toMatchObject({ code: "ENOENT" });
  await expect(access(join(existing, "neighbor"))).resolves.toBeUndefined();
});
