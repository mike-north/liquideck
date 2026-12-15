/** Only known obsolete accepted storage may be reclaimed; producer ownership and later publications survive removal I/O. */
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it, vi } from "vitest";

import { BuildPruner, publishBuild } from "../../src/live/build-storage.js";
import { writeCurrent, writeJson } from "../../src/live/live-folder.js";

/** A removal failure is injected before the real filesystem call; there is no permission-denial workaround. */
const io = vi.hoisted<{ fail: boolean }>(() => ({ fail: false }));
vi.mock("node:fs/promises", async importOriginal => {
  const native = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...native,
    async rm(...args: Parameters<typeof native.rm>) {
      if (io.fail && String(args[0]).includes(".prune-")) throw new Error("SENTINEL_REMOVAL_FAILURE");
      return native.rm(...args);
    },
  };
});

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => { io.fail = false; for (const dispose of cleanup.splice(0).reverse()) await dispose(); });

/** Complete sentinel directories stand in for immutable code; all fixtures and cleanup stay in this worktree. */
async function fixture() {
  const temporary = fileURLToPath(new URL("../../../../temp/", import.meta.url));
  await mkdir(temporary, { recursive: true });
  const folder = await mkdtemp(join(temporary, "build-storage-"));
  cleanup.push(() => rm(folder, { recursive: true, force: true }));
  return {
    folder,
    pruner: new BuildPruner(folder),
    async publish(id: string) {
      const staging = await mkdtemp(join(folder, ".build-"));
      await writeFile(join(staging, "build.json"), "sentinel");
      const { release } = await publishBuild(folder, staging, id);
      cleanup.push(release);
      await rm(staging, { recursive: true, force: true });
      return release;
    },
  };
}

it("removes only explicitly obsolete accepted builds, preserving selections, unknown complete builds, staging, files and symlinks", async () => {
  const p = await fixture();
  const [obsolete, current, previous, pending, unknown] = ["1", "2", "3", "4", "5"].map(value => value.repeat(64));
  if (obsolete === undefined || current === undefined || previous === undefined || pending === undefined || unknown === undefined) throw new Error("Five identities required.");
  for (const id of [obsolete, current, previous, pending, unknown]) { const release = await p.publish(id); await release(); }
  await writeCurrent(p.folder, current);
  await writeJson(join(p.folder, "request.json"), { id: pending, at: new Date().toISOString() });
  await mkdir(join(p.folder, ".build-in-progress"));
  await writeFile(join(p.folder, "unrelated"), "retain");
  const hashFile = "6".repeat(64);
  const hashLink = "7".repeat(64);
  await writeFile(join(p.folder, hashFile), "retain");
  await symlink(join(p.folder, ".build-in-progress"), join(p.folder, hashLink), "dir");
  const removed = await p.pruner.prune([obsolete, current, pending, hashFile, hashLink]);
  expect(removed).toEqual([obsolete]);
  const names = await readdir(p.folder);
  expect(names).not.toContain(obsolete);
  for (const name of [current, previous, pending, unknown, hashFile, hashLink, ".build-in-progress", "unrelated"]) expect(names).toContain(name);
  // Once newer accepted state makes the former references obsolete, they are
  // real deletion candidates; unknown directory existence never is proof.
  await writeCurrent(p.folder, previous);
  await writeJson(join(p.folder, "request.json"), { id: previous, at: new Date().toISOString() });
  expect(await p.pruner.prune([current, pending])).toEqual([current, pending]);
  expect(await readFile(join(p.folder, unknown, "build.json"), "utf8")).toBe("sentinel");
});

it("protects a complete publication owned before selection, including a reused obsolete accepted hash", async () => {
  const p = await fixture();
  const id = "a".repeat(64);
  const original = await p.publish(id); await original();
  const producer = await p.publish(id);
  expect(await p.pruner.prune([id])).toEqual([]);
  expect(await readFile(join(p.folder, id, "build.json"), "utf8")).toBe("sentinel");
  await producer();
  expect(await p.pruner.prune([id])).toEqual([id]);
  expect(await readdir(p.folder)).not.toContain(id);
});

it("allows concurrent same-hash producers and keeps storage until every producer has released it", async () => {
  const p = await fixture();
  const id = "d".repeat(64);
  const first = await p.publish(id);
  const second = await p.publish(id);
  await first();
  expect(await p.pruner.prune([id])).toEqual([]);
  expect(await readFile(join(p.folder, id, "build.json"), "utf8")).toBe("sentinel");
  await second();
  expect(await p.pruner.prune([id])).toEqual([id]);
});

it("retains ownership of failed removal I/O and retries only its claimed old storage, without deleting a fresh same-hash publication", async () => {
  const p = await fixture();
  const id = "b".repeat(64);
  const original = await p.publish(id); await original();
  io.fail = true;
  await expect(p.pruner.prune([id])).rejects.toThrow("SENTINEL_REMOVAL_FAILURE");
  expect((await readdir(p.folder)).some(name => name.startsWith(".prune-"))).toBe(true);
  const producer = await p.publish(id);
  io.fail = false;
  expect(await p.pruner.prune([])).toEqual([]);
  expect((await readdir(p.folder)).some(name => name.startsWith(".prune-"))).toBe(false);
  expect(await readFile(join(p.folder, id, "build.json"), "utf8")).toBe("sentinel");
  await producer();
  expect(await p.pruner.prune([id])).toEqual([id]);
});

it("never treats unreadable publication state as evidence that an accepted directory is garbage", async () => {
  const p = await fixture();
  const id = "c".repeat(64);
  const release = await p.publish(id); await release();
  await writeFile(join(p.folder, "request.json"), "not JSON");
  await expect(p.pruner.prune([id])).rejects.toThrow();
  expect(await readFile(join(p.folder, id, "build.json"), "utf8")).toBe("sentinel");
});
