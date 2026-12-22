/** Values for case-only profile names remain independent on case-insensitive disks. */
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";

import { keptFiles, keptFolder } from "../../src/live/kept-files.js";

const cleanup: string[] = [];
afterEach(async () => { for (const path of cleanup.splice(0)) await rm(path, { recursive: true, force: true }); });

/** An isolated home whose state directory contains only the profiles this test creates. */
async function home(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "kept-case-"));
  cleanup.push(root);
  await mkdir(join(root, ".local/state/liquideck-kept"), { recursive: true });
  return root;
}

it("loads deck and Deck's own values when both profiles already have saves", async () => {
  const root = await home();
  for (const [name, n] of [["deck", 1], ["Deck", 2]] as const) {
    const folder = keptFolder(root, name);
    await mkdir(folder);
    await writeFile(join(folder, "count.json"), JSON.stringify({ n }));
  }
  for (const [name, n] of [["deck", 1], ["Deck", 2]] as const) {
    const files = keptFiles(keptFolder(root, name), root);
    files.hold(true);
    expect(await files.storage.read("count")).toBe(JSON.stringify({ n }));
    await files.release();
  }
});

it("starts a fresh Deck alongside a deck with saved values", async () => {
  const root = await home();
  const lower = keptFolder(root, "deck");
  await mkdir(lower);
  await writeFile(join(lower, "count.json"), '{"n":42}');
  const files = keptFiles(keptFolder(root, "Deck"), root);
  files.hold(true);
  expect(await files.storage.read("count")).toBeUndefined();
  await files.storage.write("count", '{"n":7}');
  expect(await files.storage.read("count")).toBe('{"n":7}');
  expect(await readFile(join(lower, "count.json"), "utf8")).toBe('{"n":42}');
  await files.release();
});
