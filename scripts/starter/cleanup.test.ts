/** The starter's disposable projects are removed unless a failure is explicitly retained. */
import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, it, vi } from "vitest";

import { cleanupScratch } from "./cleanup.ts";

const dirs: string[] = [];
/** Give each case a directory it owns, including when an assertion fails. */
async function directory(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "liquideck-cleanup-test-"));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

it("removes a successful run even when retention is requested", async () => {
  const dir = await directory();
  await cleanupScratch(dir, false, true, vi.fn());
  await expect(access(dir)).rejects.toMatchObject({ code: "ENOENT" });
});

it("removes a failed run without a retention request", async () => {
  const dir = await directory();
  await cleanupScratch(dir, true, false, vi.fn());
  await expect(access(dir)).rejects.toMatchObject({ code: "ENOENT" });
});

it("keeps a failed run on request and reports its path", async () => {
  const dir = await directory();
  const report = vi.fn();
  await cleanupScratch(dir, true, true, report);
  await expect(access(dir)).resolves.toBeUndefined();
  expect(report).toHaveBeenCalledOnce();
  expect(report.mock.calls[0]?.[0]).toContain(dir);
});
