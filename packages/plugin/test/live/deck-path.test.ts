/**
 * The PATH a deck's code receives: the system directories first, then the
 * usual user tool directories, with the home directory expanded.
 */
import { isAbsolute } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { deckEnvironment, deckPath } from "../../src/live/deck-path.js";

describe("deckPath", () => {
  it("lists the system directories, then the user tool directories, in order, with the home expanded", () => {
    expect(deckPath("/Users/sentinel")).toBe("/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin:/Users/sentinel/.local/bin:/Users/sentinel/.cargo/bin");
  });

  it("puts the system directories before any user tool directory so a system binary wins", () => {
    const entries = deckPath("/Users/sentinel").split(":");
    expect(entries.slice(0, 4)).toEqual(["/usr/bin", "/bin", "/usr/sbin", "/sbin"]);
  });

  it("keeps directories that do not exist and replaces only the user directories when injected", () => {
    expect(deckPath("/nonexistent", ["/also/nonexistent"])).toBe("/usr/bin:/bin:/usr/sbin:/sbin:/also/nonexistent");
  });

  it("leaves out the directories under the home folder when there is none rather than add relative ones", () => {
    expect(deckPath(undefined)).toBe("/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin");
  });
});

describe("deckEnvironment", () => {
  const SYSTEM = "/usr/bin:/bin:/usr/sbin:/sbin";

  it("expands the user directories under the environment's HOME and keeps every other variable", () => {
    const env = deckEnvironment({ HOME: "/Users/sentinel", OTHER: "kept", PATH: "/replaced" });
    expect(env["PATH"]).toBe(`${SYSTEM}:/opt/homebrew/bin:/usr/local/bin:/Users/sentinel/.local/bin:/Users/sentinel/.cargo/bin`);
    expect(env["OTHER"]).toBe("kept");
    expect(env["HOME"]).toBe("/Users/sentinel");
  });

  // The plugin's one home rule (see home-rule.test.ts): a missing, empty or
  // relative HOME names no home folder, and the deck's PATH never falls back
  // to the operating system's, which a run under a temporary HOME must not reach.
  it.each([
    ["missing", {}, /HOME is not set/],
    ["empty", { HOME: "" }, /HOME is empty/],
    ["relative", { HOME: "relative/home" }, /HOME is the relative path "relative\/home"/],
  ])("leaves the home directories out and says why when HOME is %s, never falling back to the operating system's home", (_label, base, seen) => {
    const reasons: string[] = [];
    const env = deckEnvironment({ ...base, OTHER: "kept" }, undefined, (reason) => { reasons.push(reason); });
    expect(env["PATH"]).toBe(`${SYSTEM}:/opt/homebrew/bin:/usr/local/bin`);
    expect(env["OTHER"]).toBe("kept");
    expect(reasons).toHaveLength(1);
    expect(reasons[0]).toMatch(seen);
    expect(reasons[0]).toMatch(/Set HOME to the absolute path/);
  });

  it("says nothing when HOME is a home folder", () => {
    const reasons: string[] = [];
    deckEnvironment({ HOME: "/Users/sentinel" }, undefined, (reason) => { reasons.push(reason); });
    expect(reasons).toEqual([]);
  });

  it("starts from the app's own environment when none is given, keeping all of it", () => {
    vi.stubEnv("LIQUIDECK_DECK_PATH_SENTINEL", "from-app");
    vi.stubEnv("HOME", "/Users/sentinel");
    try {
      const env = deckEnvironment(undefined);
      expect(env["LIQUIDECK_DECK_PATH_SENTINEL"]).toBe("from-app");
      expect(env["PATH"]).toBe(`${SYSTEM}:/opt/homebrew/bin:/usr/local/bin:/Users/sentinel/.local/bin:/Users/sentinel/.cargo/bin`);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("leaves the home-based directories out when HOME is empty, so no entry is relative", () => {
    const entries = (deckEnvironment({ HOME: "" })["PATH"] ?? "").split(":");
    expect(entries).toEqual(["/usr/bin", "/bin", "/usr/sbin", "/sbin", "/opt/homebrew/bin", "/usr/local/bin"]);
    expect(entries.every(entry => isAbsolute(entry))).toBe(true);
  });
});
