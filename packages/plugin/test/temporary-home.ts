/**
 * A temporary home folder for the test process itself.
 *
 * A deck worker, a plugin process or a child started without its own
 * environment inherits this process's `HOME`, and inside a worker
 * `os.homedir()` follows this process's `HOME` whatever environment the
 * worker was given. So a test file that starts any of them points its own
 * `HOME` at a fresh temporary folder for the whole file, and puts the old
 * value back afterwards: code under test that wrongly reaches for the home
 * folder then lands in a folder the test owns, never in the home folder of
 * whoever runs the tests, where the secret store and kept data live.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect } from "vitest";

/**
 * Pin this test file's process `HOME` to a fresh temporary folder, from
 * before its first test until after its last.
 *
 * @returns The folder, once the file's tests have started.
 */
export function useTemporaryHome(): { readonly folder: () => string } {
  const previous = process.env["HOME"];
  let folder: string | undefined;
  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), "liquideck-test-home-"));
    process.env["HOME"] = folder;
    expect(homedir()).toBe(folder);
  });
  afterAll(async () => {
    if (previous === undefined) delete process.env["HOME"];
    else process.env["HOME"] = previous;
    if (folder !== undefined) await rm(folder, { recursive: true, force: true });
  });
  return {
    folder: () => {
      if (folder === undefined) throw new Error("The temporary home folder exists only while the file's tests run.");
      return folder;
    },
  };
}
