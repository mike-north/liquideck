/**
 * The order of the kept-data folder's sweep and a save made just after the
 * build is handed the folder. From `docs/research/kept-sources.md` §3 and §7:
 * the next holder removes a cut-short save's temporary file when it is handed
 * the folder, before it reads or writes, since only the holder writes there.
 * A save that started first could have its own temporary file listed and
 * removed by that sweep, and be lost.
 *
 * Listing the folder is held here until the test lets it go, so the sweep is
 * certainly still running when the save is made; everything else is the real
 * file system.
 *
 * @see ../../../../docs/research/kept-sources.md
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";

import { keptFiles } from "../../src/live/kept-files.js";

/** While `held` is set, listing a folder waits for it. */
const gate = vi.hoisted(() => ({ held: undefined as Promise<void> | undefined }));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    readdir: async (...args: Parameters<typeof actual.readdir>) => {
      if (gate.held !== undefined) await gate.held;
      return actual.readdir(...args);
    },
  };
});

const cleanup: string[] = [];
afterEach(async () => {
  gate.held = undefined;
  for (const path of cleanup.splice(0)) await rm(path, { recursive: true, force: true });
});

it("starts a save made just after hold only once the sweep has removed the stray temporary files", async () => {
  const root = await mkdtemp(join(tmpdir(), "kept-files-sweep-"));
  cleanup.push(root);
  const path = join(root, "kept-deck");
  await mkdir(path);
  await writeFile(join(path, "count.json.0b5e1c7a-stray.tmp"), '{"n":2}');
  let letListingGo = (): void => undefined;
  gate.held = new Promise((resolve) => { letListingGo = resolve; });
  const files = keptFiles(path);
  files.hold(true);
  const writing = files.storage.write("count", '{"n":1}');
  await new Promise((resolve) => setTimeout(resolve, 50));
  // The sweep is still listing the folder, so the save has not begun.
  expect(readdirSync(path)).toEqual(["count.json.0b5e1c7a-stray.tmp"]);
  letListingGo();
  await writing;
  expect(readdirSync(path)).toEqual(["count.json"]);
  expect(readFileSync(join(path, "count.json"), "utf8")).toBe('{"n":1}');
  expect(existsSync(join(path, "count.json.0b5e1c7a-stray.tmp"))).toBe(false);
});


it("leaves an unconfirmed predecessor's temporary save alone while successor reads proceed", async () => {
  const root = await mkdtemp(join(tmpdir(), "kept-files-uncertain-"));
  cleanup.push(root);
  const pending = join(root, "count.json.old-writer.tmp");
  await writeFile(pending, '{"n":2}');
  await writeFile(join(root, "count.json"), '{"n":1}');
  const files = keptFiles(root);
  files.hold(false);
  expect(await files.storage.read("count")).toBe('{"n":1}');
  expect(readFileSync(pending, "utf8")).toBe('{"n":2}');
});
