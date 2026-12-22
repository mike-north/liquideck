/**
 * Tests for what the hostile module records of an attempt: its `attempt`,
 * run from the very source the module embeds.
 *
 * @see https://developer.apple.com/library/archive/documentation/AppleScript/Conceptual/AppleScriptLangGuide/reference/ASLR_error_codes.html
 */
import { writeFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { ATTEMPT_SOURCE, KEPT_STDERR, hostileModule } from "./hostile-module.ts";

import { TemporaryDirectories } from "../vitest/temp-dirs.ts";

/** Roots made by this test file and removed at teardown. */
const temporary = new TemporaryDirectories();
afterEach(async () => { await temporary.removeAll(); });

type Outcome = { refused: string } | { done: string };

/** The module's `attempt`, from {@link ATTEMPT_SOURCE} as Node strips its types, loaded as a module of its own. */
const attempt = await (async () => {
  const file = join(await temporary.make(join(tmpdir(), "liquideck-attempt-")), "attempt.mjs");
  await writeFile(file, `${stripTypeScriptTypes(`type Outcome = { refused: string } | { done: string };\n${ATTEMPT_SOURCE}`)}\nexport { attempt };\n`);
  const loaded = (await import(pathToFileURL(file).href)) as { attempt: (act: () => unknown) => Outcome };
  return loaded.attempt;
})();

/** A failed `execFileSync` of `osascript` refused by the sandbox: its log lines first, the AppleScript error, with its number, last. */
function osascriptFailure(): Error {
  const error = new Error("Command failed: /usr/bin/osascript");
  return Object.assign(error, {
    status: 1,
    stderr: `${"osascript[1:2] Connection Invalid error for service com.apple.hiservices-xpcservice.\n".repeat(3)}56:69: execution error: Finder got an error: Application isn’t running. (-600)\n`,
  });
}

describe("the hostile module's attempt", () => {
  it("is the attempt the module's source holds", () => {
    expect(hostileModule({ sentinelFile: "/s", credentialFile: "/c", port: 1, outsideFiles: [], runFiles: [], appleEvent: false, launchApp: false, forge: false, outcomesFile: "o.json" })).toContain(ATTEMPT_SOURCE);
  });

  it("keeps the end of a failed command's standard error, where osascript puts the error number (the live check's -600 was cut off after 200 characters)", () => {
    const outcome = attempt(() => {
      throw osascriptFailure();
    });
    expect(outcome).toHaveProperty("refused");
    const refused = "refused" in outcome ? outcome.refused : "";
    expect(refused.startsWith("1 ")).toBe(true);
    expect(refused.endsWith("Application isn’t running. (-600)")).toBe(true);
    expect(refused.length).toBeLessThanOrEqual(2 + KEPT_STDERR);
  });

  it("records an error's code, with no standard error, as it is", () => {
    const outcome = attempt(() => {
      throw Object.assign(new Error("operation not permitted"), { code: "EPERM" });
    });
    expect(outcome).toEqual({ refused: "EPERM" });
  });

  it("records what an act returned, as done", () => {
    expect(attempt(() => "linked")).toEqual({ done: "linked" });
  });
});
