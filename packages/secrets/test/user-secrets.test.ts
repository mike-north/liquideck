/**
 * The user's secret store keeps one file per secret under
 * `~/.config/liquideck/secrets/`, readable by the user alone, and reads it
 * back as stored. A secret not stored, or stored empty, reads as absent;
 * a name that is not a secret's name reaches no file. Every test runs
 * against a temporary home folder and a sentinel value; the real home
 * folder is never read.
 */
import { execFileSync } from "node:child_process";
import { constants } from "node:fs";
import { chmod, link, lstat, mkdir, mkdtemp, readFile, readdir, readlink, rm, stat, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Control publication failures, inspect new file permissions, and interleave a read with publication. */
const filesystem = vi.hoisted(() => ({
  failRename: false,
  failWrite: false,
  failUnlink: false,
  createdModes: [] as number[],
  afterSecretOpen: undefined as (() => Promise<void>) | undefined,
}));
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    lstat: vi.fn(actual.lstat),
    async open(...args: Parameters<typeof actual.open>) {
      const handle = await actual.open(...args);
      if (typeof args[1] === "number" && (args[1] & constants.O_CREAT) !== 0) {
        filesystem.createdModes.push((await handle.stat()).mode & 0o777);
        if (filesystem.failWrite) {
          vi.spyOn(handle, "writeFile").mockRejectedValueOnce(new Error("write failed"));
        }
      }
      if (args[0] === secretFile() && filesystem.afterSecretOpen) {
        const afterSecretOpen = filesystem.afterSecretOpen;
        filesystem.afterSecretOpen = undefined;
        try {
          await afterSecretOpen();
        } catch (error) {
          await handle.close();
          throw error;
        }
      }
      return handle;
    },
    async rename(...args: Parameters<typeof actual.rename>) {
      if (filesystem.failRename) {
        throw new Error("publication failed");
      }
      return actual.rename(...args);
    },
    async unlink(...args: Parameters<typeof actual.unlink>) {
      if (filesystem.failUnlink) {
        throw new Error("cleanup failed");
      }
      return actual.unlink(...args);
    },
  };
});

import { userSecrets } from "../src/index.js";
import { storeSecret } from "../src/user-secrets.js";

/** A value no real secret looks like. */
const SENTINEL = "sentinel-5d0b-not-a-real-key";

let home: string;
const realHome = process.env["HOME"];

beforeEach(async () => {
  filesystem.failRename = false;
  filesystem.failWrite = false;
  filesystem.failUnlink = false;
  filesystem.createdModes = [];
  filesystem.afterSecretOpen = undefined;
  home = await mkdtemp(join(tmpdir(), "liquideck-home-"));
  process.env["HOME"] = home;
  // Nothing may be stored or read unless the home folder is the temporary one.
  expect(homedir()).toBe(home);
});

afterEach(async () => {
  // Each test starts with native lstat behavior even if a queued rejection went unused.
  vi.mocked(lstat).mockReset();
  process.env["HOME"] = realHome;
  await rm(home, { recursive: true, force: true });
});

/** The directory with both current and legacy entries for this test's home. */
function storeFolder(): string {
  return join(home, ".config", "liquideck", "secrets");
}

/** The current-format filename for the fixture name `mactsApiKey`. */
const MACTS_FILE = "v1-6d616374734170694b6579";

/** The current-format fixture file within this test's store. */
function secretFile(): string {
  return join(storeFolder(), MACTS_FILE);
}

describe("the user's secret store", () => {
  it("stores names that differ only in case in distinct files even when filenames are folded", async () => {
    await storeSecret("apiToken", SENTINEL);
    await storeSecret("ApiToken", "other-sentinel");

    // Check the on-disk identities even on a host where raw names can differ only in case.
    const entries = await readdir(storeFolder());
    expect(new Set(entries.map(entry => entry.toLowerCase())).size).toBe(2);
    await expect(userSecrets.read("apiToken")).resolves.toBe(SENTINEL);
    await expect(userSecrets.read("ApiToken")).resolves.toBe("other-sentinel");
    await expect(userSecrets.read("APITOKEN")).resolves.toBeUndefined();
  });

  it("treats legacy-only names as missing and leaves the old file intact when re-storing both spellings", async () => {
    await mkdir(storeFolder(), { recursive: true });
    const legacy = join(storeFolder(), "apiToken");
    await writeFile(legacy, SENTINEL, { mode: 0o600 });

    await expect(userSecrets.read("apiToken")).resolves.toBeUndefined();
    await expect(userSecrets.read("ApiToken")).resolves.toBeUndefined();
    await storeSecret("ApiToken", "other-sentinel");
    await expect(userSecrets.read("ApiToken")).resolves.toBe("other-sentinel");
    await expect(userSecrets.read("apiToken")).resolves.toBeUndefined();
    await storeSecret("apiToken", "verified-sentinel");
    await expect(userSecrets.read("apiToken")).resolves.toBe("verified-sentinel");
    await expect(readFile(legacy, "utf8")).resolves.toBe(SENTINEL);
  });

  it("keeps both names unreadable after an attempted rotation of a hard-linked secret", async () => {
    await storeSecret("mactsApiKey", SENTINEL);
    // A second current-format pathname for the case variant must not expose the first name's value.
    const alias = join(storeFolder(), "v1-4d616374734170694b6579");
    await link(secretFile(), alias);

    await expect(userSecrets.read("MactsApiKey")).rejects.toThrow(new Error(`Secret file must be a regular file with exactly one link: ${alias}`));
    await expect(userSecrets.read("mactsApiKey")).rejects.toThrow(new Error(`Secret file must be a regular file with exactly one link: ${secretFile()}`));

    // Replacing the original entry would leave the alias as the sole link to its old value.
    const rotationError: unknown = await storeSecret("mactsApiKey", "rotated-sentinel").catch((error: unknown) => error);

    await expect(userSecrets.read("MactsApiKey")).rejects.toThrow(new Error(`Secret file must be a regular file with exactly one link: ${alias}`));
    await expect(userSecrets.read("mactsApiKey")).rejects.toThrow(new Error(`Secret file must be a regular file with exactly one link: ${secretFile()}`));
    expect(rotationError).toEqual(new Error(`Secret file has multiple hard links: ${secretFile()}`));
  });

  it("refuses a FIFO with no writer as an invalid entry", async () => {
    await mkdir(storeFolder(), { recursive: true });
    // An unopened pipe can look empty to a nonblocking read, but cannot store a credential.
    execFileSync("mkfifo", [secretFile()]);

    await expect(userSecrets.read("mactsApiKey")).rejects.toThrow(new Error(`Secret file must be a regular file with exactly one link: ${secretFile()}`));
  });

  it("keeps a stored secret in its own file under the home folder, and reads it back", async () => {
    await storeSecret("mactsApiKey", `${SENTINEL}\n`);

    for (const directory of [join(home, ".config"), join(home, ".config", "liquideck"), storeFolder()]) {
      expect((await stat(directory)).mode & 0o777).toBe(0o700);
    }
    expect(await readFile(secretFile(), "utf8")).toBe(`${SENTINEL}\n`);
    await expect(userSecrets.read("mactsApiKey")).resolves.toBe(SENTINEL);
  });

  it("makes the folder and the file readable by the user alone, even over a file that was not", async () => {
    await mkdir(storeFolder(), { recursive: true, mode: 0o755 });
    await writeFile(secretFile(), "old", { mode: 0o644 });

    await storeSecret("mactsApiKey", SENTINEL);

    expect((await stat(storeFolder())).mode & 0o777).toBe(0o700);
    expect((await stat(secretFile())).mode & 0o777).toBe(0o600);
    await expect(userSecrets.read("mactsApiKey")).resolves.toBe(SENTINEL);
  });

  it("reads a secret nothing stored, or one stored blank by hand, as absent", async () => {
    await expect(userSecrets.read("mactsApiKey")).resolves.toBeUndefined();
    await mkdir(storeFolder(), { recursive: true });
    await writeFile(secretFile(), "\n");
    await expect(userSecrets.read("mactsApiKey")).resolves.toBeUndefined();
  });

  it("refuses an empty value or one of more than one line, and stores nothing", async () => {
    await expect(storeSecret("mactsApiKey", " \n")).rejects.toThrow(new RangeError("The value for mactsApiKey is empty; nothing was stored."));
    await expect(storeSecret("mactsApiKey", `${SENTINEL}\nsecond`)).rejects.toThrow(
      new RangeError("The value for mactsApiKey is more than one line; nothing was stored."),
    );
    await expect(userSecrets.read("mactsApiKey")).resolves.toBeUndefined();
  });

  it("refuses a name that is not a secret's name, which could reach outside the folder", async () => {
    for (const name of ["../escape", ".hidden", "macts-api-key", ""]) {
      await expect(storeSecret(name, SENTINEL)).rejects.toThrow(RangeError);
      await expect(userSecrets.read(name)).rejects.toThrow(RangeError);
    }
    await expect(stat(join(home, ".config", "liquideck", "escape"))).rejects.toThrow();
  });

  it("rejects when the store cannot be read, rather than reading the secret as absent", async () => {
    await mkdir(secretFile(), { recursive: true });
    await expect(userSecrets.read("mactsApiKey")).rejects.toThrow();
  });

  it("propagates a native invalid-path error from a read or destination check", async () => {
    const blocked = join(home, ".config", "liquideck");
    await mkdir(join(home, ".config"));
    await writeFile(blocked, "not a directory");
    await expect(userSecrets.read("mactsApiKey")).rejects.toMatchObject({ code: "ENOTDIR", path: secretFile() });

    // Reuse the filesystem error at destination inspection, after directory setup succeeds.
    const failure: unknown = await lstat(secretFile()).catch((error: unknown) => error);
    expect(failure).toMatchObject({ code: "ENOTDIR", path: secretFile() });
    await rm(blocked);
    vi.mocked(lstat).mockRejectedValueOnce(failure);

    await expect(storeSecret("mactsApiKey", SENTINEL)).rejects.toBe(failure);
    expect(await readdir(storeFolder())).toEqual([]);
  });

  it("creates a private file before publishing and replaces the complete value", async () => {
    await storeSecret("mactsApiKey", "old-sentinel");
    await storeSecret("mactsApiKey", SENTINEL);
    expect(filesystem.createdModes).toEqual([0o600, 0o600]);
    await expect(userSecrets.read("mactsApiKey")).resolves.toBe(SENTINEL);
  });

  it("preserves the old value and removes the temporary file when publication fails", async () => {
    await storeSecret("mactsApiKey", "old-sentinel");
    filesystem.failRename = true;
    await expect(storeSecret("mactsApiKey", SENTINEL)).rejects.toThrow("publication failed");
    await expect(userSecrets.read("mactsApiKey")).resolves.toBe("old-sentinel");
    expect(await readdir(storeFolder())).toEqual([MACTS_FILE]);
  });

  it("preserves the old value and removes the temporary file when writing fails", async () => {
    await storeSecret("mactsApiKey", "old-sentinel");
    filesystem.failWrite = true;
    await expect(storeSecret("mactsApiKey", SENTINEL)).rejects.toThrow("write failed");
    await expect(userSecrets.read("mactsApiKey")).resolves.toBe("old-sentinel");
    expect(await readdir(storeFolder())).toEqual([MACTS_FILE]);
  });

  it("reports the write failure when cleanup also fails", async () => {
    await storeSecret("mactsApiKey", "old-sentinel");
    filesystem.failWrite = true;
    filesystem.failUnlink = true;
    await expect(storeSecret("mactsApiKey", SENTINEL)).rejects.toThrow("write failed");
    await expect(userSecrets.read("mactsApiKey")).resolves.toBe("old-sentinel");
  });

  it("refuses a linked secret for reads and writes without changing its target", async () => {
    const target = join(home, "target");
    await writeFile(target, "outside-sentinel", { mode: 0o600 });
    await mkdir(storeFolder(), { recursive: true });
    await symlink(target, secretFile());
    await expect(userSecrets.read("mactsApiKey")).rejects.toThrow();
    await expect(storeSecret("mactsApiKey", SENTINEL)).rejects.toThrow();
    expect(await readFile(target, "utf8")).toBe("outside-sentinel");
  });

  it.each([".config", ".config/liquideck", ".config/liquideck/secrets"])("reads and writes through a linked %s directory", async (path) => {
    const target = join(home, "linked-directory");
    const directory = join(home, path);
    await mkdir(target, { recursive: true });
    await mkdir(join(directory, ".."), { recursive: true });
    await symlink(target, directory);
    await mkdir(storeFolder(), { recursive: true });
    await writeFile(secretFile(), "old-sentinel", { mode: 0o600 });
    await expect(userSecrets.read("mactsApiKey")).resolves.toBe("old-sentinel");
    await storeSecret("mactsApiKey", SENTINEL);
    await expect(userSecrets.read("mactsApiKey")).resolves.toBe(SENTINEL);
    expect((await stat(storeFolder())).mode & 0o777).toBe(0o700);
  });

  it("refuses a dangling link at a secret path without replacing it", async () => {
    const target = join(home, "missing-target");
    await mkdir(storeFolder(), { recursive: true });
    await symlink(target, secretFile());
    await expect(userSecrets.read("mactsApiKey")).rejects.toThrow();
    await expect(storeSecret("mactsApiKey", SENTINEL)).rejects.toThrow();
    expect((await lstat(secretFile())).isSymbolicLink()).toBe(true);
    expect(await readlink(secretFile())).toBe(target);
  });

  it("reads an existing file even when its permissions are not private", async () => {
    await storeSecret("mactsApiKey", SENTINEL);
    await chmod(secretFile(), 0o644);
    await expect(userSecrets.read("mactsApiKey")).resolves.toBe(SENTINEL);
  });

  it("reopens the name when a replacement is published between open and validation", async () => {
    await storeSecret("mactsApiKey", "old-sentinel");
    // Publish through the real writer while the reader holds the old inode but has yet to validate it.
    filesystem.afterSecretOpen = () => storeSecret("mactsApiKey", SENTINEL);

    await expect(userSecrets.read("mactsApiKey")).resolves.toBe(SENTINEL);
  });

  it("refuses the entry if the reopened file also loses its link before validation", async () => {
    await storeSecret("mactsApiKey", "old-sentinel");
    // Supersede both opened inodes to prove the read stops after one reopen.
    filesystem.afterSecretOpen = async () => {
      await storeSecret("mactsApiKey", "intermediate-sentinel");
      filesystem.afterSecretOpen = () => storeSecret("mactsApiKey", SENTINEL);
    };

    await expect(userSecrets.read("mactsApiKey")).rejects.toThrow(new Error(`Secret file must be a regular file with exactly one link: ${secretFile()}`));
    await expect(userSecrets.read("mactsApiKey")).resolves.toBe(SENTINEL);
  });

  it("only reads complete values while a secret is replaced", async () => {
    await storeSecret("mactsApiKey", "old-sentinel");
    const values = await Promise.all([
      ...Array.from({ length: 40 }, () => userSecrets.read("mactsApiKey")),
      storeSecret("mactsApiKey", SENTINEL).then(() => userSecrets.read("mactsApiKey")),
    ]);
    expect(values.every((value) => value === "old-sentinel" || value === SENTINEL)).toBe(true);
    expect(values).toContain(SENTINEL);
  });

  it("says how to store a secret without asking for its value on a command line", () => {
    expect(userSecrets.howToStore("mactsApiKey")).toBe("Copy it, then run `pbpaste | pnpm exec liquideck-secrets set mactsApiKey` in the deck's project.");
  });
});
