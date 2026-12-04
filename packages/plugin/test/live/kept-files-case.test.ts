/**
 * Old folder detection needs directory-entry spelling, independently of the
 * host volume. Native I/O supplies all data; lstat additionally resolves Deck
 * to deck on case-sensitive hosts to exercise a case-insensitive lookup.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";

import { keptFiles, keptFolder } from "../../src/live/kept-files.js";

vi.mock("node:fs/promises", async importOriginal => {
  const native = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...native,
    async lstat(...args: Parameters<typeof native.lstat>) {
      try { return await native.lstat(...args); }
      catch (error) {
        const path = args[0];
        if (typeof path === "string" && basename(path) === "Deck" && error instanceof Error && "code" in error && error.code === "ENOENT") {
          return native.lstat(join(dirname(path), "deck"), args[1]);
        }
        throw error;
      }
    },
  };
});

const cleanup: string[] = [];
afterEach(async () => { for (const path of cleanup.splice(0)) await rm(path, { recursive: true, force: true }); });

/** An isolated home whose state directory contains only the profiles this test creates. */
async function home(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "kept-case-"));
  cleanup.push(root);
  await mkdir(join(root, ".local/state/liquideck"), { recursive: true });
  await mkdir(join(root, ".local/state/liquideck-kept"), { recursive: true });
  return root;
}

it("loads both deck and Deck's own values when both current folders already exist", async () => {
  const root = await home();
  for (const [name, n] of [["deck", 1], ["Deck", 2]] as const) {
    const folder = keptFolder(root, name);
    await mkdir(folder);
    await writeFile(join(folder, "count.json"), JSON.stringify({ n }));
  }
  for (const [name, n] of [["deck", 1], ["Deck", 2]] as const) {
    const files = keptFiles(keptFolder(root, name), { home: root, profileName: name });
    files.hold(true);
    expect(await files.storage.read("count")).toBe(JSON.stringify({ n }));
  }
});

it("allows a fresh Deck without treating a former deck as its own data", async () => {
  const root = await home();
  const lower = join(root, ".local/state/liquideck/deck");
  await mkdir(lower);
  await writeFile(join(lower, "count.json"), '{"n":42}');
  const files = keptFiles(keptFolder(root, "Deck"), { home: root, profileName: "Deck" });
  files.hold(true);
  expect(await files.storage.read("count")).toBeUndefined();
  await files.storage.write("count", '{"n":7}');
  expect(await files.storage.read("count")).toBe('{"n":7}');
  expect(await readFile(join(lower, "count.json"), "utf8")).toBe('{"n":42}');
});

it("still refuses a genuine old Deck entry spelled exactly Deck", async () => {
  const root = await home();
  const legacy = join(root, ".local/state/liquideck/Deck");
  await mkdir(legacy);
  await writeFile(join(legacy, "count.json"), '{"n":42}');
  const files = keptFiles(keptFolder(root, "Deck"), { home: root, profileName: "Deck" });
  files.hold(true);
  await expect(files.storage.read("count")).rejects.toThrow(legacy);
  expect(await readFile(join(legacy, "count.json"), "utf8")).toBe('{"n":42}');
});
