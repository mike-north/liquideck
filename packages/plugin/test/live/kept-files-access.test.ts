/**
 * Kept storage may inspect its own old folder but cannot use unrelated app
 * files as evidence of ownership. Observe native reads while decoy profile
 * stores sit beside a disposable home's LiquiDeck state directory.
 */
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";

import { keptFiles, keptFolder } from "../../src/live/kept-files.js";

/** Read observations are reset after fixture setup; all observed I/O still uses the native filesystem. */
const access = vi.hoisted(() => ({ paths: [] as string[] }));
vi.mock("node:fs/promises", async importOriginal => {
  const native = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...native,
    async readFile(...args: Parameters<typeof readFile>) {
      access.paths.push(typeof args[0] === "string" ? args[0] : "<non-path>");
      return native.readFile(...args);
    },
    async readdir(...args: Parameters<typeof readdir>) {
      access.paths.push(String(args[0]));
      return native.readdir(...args);
    },
    async lstat(...args: Parameters<typeof lstat>) {
      access.paths.push(String(args[0]));
      return native.lstat(...args);
    },
  };
});

const cleanup: string[] = [];
afterEach(async () => { for (const path of cleanup.splice(0)) await rm(path, { recursive: true, force: true }); });

it("reads only LiquiDeck state even when other profile folders are present", async () => {
  const home = await mkdtemp(join(tmpdir(), "kept-access-"));
  cleanup.push(home);
  const state = join(home, ".local/state/liquideck");
  const current = join(home, ".local/state/liquideck-kept");
  const legacy = join(state, "-team-a-b");
  await mkdir(legacy, { recursive: true });
  await writeFile(join(legacy, "count.json"), '{"n":42}');
  const decoys = [join(home, "ProfilesV2"), join(home, "ProfilesV3")];
  for (const decoy of decoys) {
    await mkdir(join(decoy, "other.sdProfile"), { recursive: true });
    await writeFile(join(decoy, "other.sdProfile/manifest.json"), JSON.stringify({ Name: "@team/a-b" }));
  }
  // Nearby app-like folders are unrelated to ownership of kept values.
  const profile = { home, profileName: "@team/a-b" };
  access.paths.length = 0;
  const old = keptFiles(keptFolder(home, profile.profileName), profile);
  old.hold(true);
  await expect(old.storage.read("count")).rejects.toThrow(legacy);
  await old.release();

  const fresh = keptFiles(keptFolder(home, "fresh"), { home, profileName: "fresh" });
  fresh.hold(true);
  await fresh.storage.write("count", '{"n":7}');
  expect(await fresh.storage.read("count")).toBe('{"n":7}');
  await fresh.release();
  expect(access.paths.length).toBeGreaterThan(0);
  expect(access.paths.filter(path => ![state, current].some(root => path === root || path.startsWith(`${root}/`)))).toEqual([]);
  expect(access.paths).not.toContain(join(legacy, "count.json"));
});
