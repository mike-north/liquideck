/**
 * A released build never removes the next build's save in progress, including
 * when its own first admission to the folder was refused and is tried again.
 *
 * @see ../../../../docs/kept-sources.md
 */
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";

import { keptFiles, keptFolder } from "../../src/live/kept-files.js";

vi.mock("node:fs/promises", async importOriginal => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  return { ...real, readdir: vi.fn(real.readdir), rename: vi.fn(real.rename) };
});

const cleanup: string[] = [];
afterEach(async () => {
  for (const path of cleanup.splice(0)) await rm(path, { recursive: true, force: true });
});

it("does not let a released build's retried admission delete the successor's staged save", async () => {
  const home = await mkdtemp(join(tmpdir(), "kept-race-"));
  cleanup.push(home);
  const profile = { home, profileName: "my-deck" };
  const former = join(home, ".local/state/liquideck/my-deck");
  const target = keptFolder(home, profile.profileName);
  await mkdir(former, { recursive: true });
  await writeFile(join(former, "count.json"), '{"n":42}');
  const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");

  // The first admission is refused, and the hand-over barrier settles anyway.
  const outgoing = keptFiles(target, profile);
  outgoing.hold(true);
  await expect(outgoing.storage.read("count")).rejects.toThrow(/Stop the old plugin/);

  await mkdir(dirname(target), { recursive: true });
  await actual.rename(former, target);

  // The retried admission is still in flight when its build is released.
  const admission = Promise.withResolvers<undefined>();
  const resumeAdmission = Promise.withResolvers<undefined>();
  vi.mocked(readdir).mockImplementationOnce(async (...args: Parameters<typeof actual.readdir>) => {
    admission.resolve(undefined);
    await resumeAdmission.promise;
    return actual.readdir(...args);
  });
  const late = outgoing.storage.read("count");
  await admission.promise;
  await outgoing.release();

  const incoming = keptFiles(target, profile);
  incoming.hold(true);
  expect(await incoming.storage.read("count")).toBe('{"n":42}');
  const staged = Promise.withResolvers<undefined>();
  const resumeSave = Promise.withResolvers<undefined>();
  vi.mocked(rename).mockImplementationOnce(async (from, to) => {
    staged.resolve(undefined);
    await resumeSave.promise;
    await actual.rename(from, to);
  });
  const save = incoming.storage.write("count", '{"n":43}');
  await staged.promise;

  resumeAdmission.resolve(undefined);
  await late.catch(() => undefined);
  resumeSave.resolve(undefined);

  await expect(save).resolves.toBeUndefined();
  expect(await readFile(join(target, "count.json"), "utf8")).toBe('{"n":43}');
  await incoming.release();
});
