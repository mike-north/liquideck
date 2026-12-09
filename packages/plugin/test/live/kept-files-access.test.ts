/**
 * Kept reads and directory inspection stay in the kept-data root and the
 * selected profile. Nearby app manifests and other profiles do not supply
 * kept values.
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

it("reads only the kept-data root and the selected profile", async () => {
  const home = await mkdtemp(join(tmpdir(), "kept-access-"));
  cleanup.push(home);
  const root = join(home, ".local/state/liquideck-kept");
  const other = keptFolder(home, "another-deck");
  await mkdir(other, { recursive: true });
  await writeFile(join(other, "count.json"), '{"n":42}');
  const decoys = [join(home, "ProfilesV2"), join(home, "ProfilesV3")];
  for (const decoy of decoys) {
    await mkdir(join(decoy, "other.sdProfile"), { recursive: true });
    await writeFile(join(decoy, "other.sdProfile/manifest.json"), JSON.stringify({ Name: "@team/a-b" }));
  }
  const target = keptFolder(home, "@team/a-b");
  access.paths.length = 0;
  const fresh = keptFiles(target, home);
  fresh.hold(true);
  await expect(fresh.storage.read("count")).resolves.toBeUndefined();
  await fresh.storage.write("count", '{"n":7}');
  expect(await fresh.storage.read("count")).toBe('{"n":7}');
  await fresh.release();
  expect(access.paths).toContain(join(target, "count.json"));
  expect(access.paths.filter(path => path !== root && path !== target && !path.startsWith(`${target}/`))).toEqual([]);
});
