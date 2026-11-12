/**
 * The plugin's one rule for the user's home folder, and the secret store's
 * copy of it. `userHome` (the plugin's resolver, used by the kept-data store
 * and the deck's `PATH`) and `userSecrets` (which resolves its folder in
 * `@liquideck/secrets`, a package that cannot import from the plugin) must
 * accept and refuse the same `HOME` values, with the same messages. One table
 * of cases drives both, so a change to either copy fails here.
 *
 * Every case uses a temporary home folder and a sentinel; the probe's name is
 * one no real secret has. The secret store is driven only through
 * `userSecrets.read` under a controlled `process.env`, so the real home
 * folder's secrets are never resolved.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { userSecrets } from "@liquideck/secrets";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { userHome } from "../src/live/user-home.js";

const SENTINEL = "SENTINEL_HOME_RULE_312";
const PROBE = "homeRule312Probe";

/** The three refusals: a `HOME` that names no folder, and the words saying which. */
const REFUSED: readonly (readonly [label: string, home: string | undefined, seen: string])[] = [
  ["missing", undefined, "HOME is not set"],
  ["empty", "", "HOME is empty"],
  ["relative", "relative/home", 'HOME is the relative path "relative/home"'],
];

/** The message every copy of the rule gives for a refusal. */
const message = (seen: string): string => `The user's home folder cannot be found: ${seen}. Set HOME to the absolute path of the home folder the deck should use, in the environment the deck runs in.`;

const realHome = process.env["HOME"];
let home: string;
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), "liquideck-home-rule-")); });
afterEach(async () => {
  if (realHome === undefined) delete process.env["HOME"];
  else process.env["HOME"] = realHome;
  await rm(home, { recursive: true, force: true });
});

/** Run the secret store under exactly this `HOME` (`undefined` unsets it). */
function secretsUnder(value: string | undefined): Promise<string | undefined> {
  if (value === undefined) delete process.env["HOME"];
  else process.env["HOME"] = value;
  return userSecrets.read(PROBE);
}

describe("a normal HOME", () => {
  it("is the home folder for the resolver", () => {
    expect(userHome({ HOME: home })).toBe(home);
  });

  it("is the home the secret store reads its secret from", async () => {
    await mkdir(join(home, ".config", "liquideck", "secrets"), { recursive: true });
    await writeFile(join(home, ".config", "liquideck", "secrets", PROBE), `${SENTINEL}\n`);
    await expect(secretsUnder(home)).resolves.toBe(SENTINEL);
  });
});

describe.each(REFUSED)("a %s HOME", (_label, value, seen) => {
  it("is refused by the resolver with the shared message", () => {
    expect(() => userHome(value === undefined ? {} : { HOME: value })).toThrow(new Error(message(seen)));
  });

  it("is refused by the secret store with the same message", async () => {
    await expect(secretsUnder(value)).rejects.toThrow(new Error(message(seen)));
  });
});
