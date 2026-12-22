/**
 * Tests for the agent's session sandbox settings: what they open and what
 * they keep shut, and where they find the run's places. Only a live session
 * proves Claude Code applies them (`check-refusals.ts`); these prove the
 * settings say what `session-sandbox.ts` says they do.
 *
 * @see https://code.claude.com/docs/en/sandboxing for `failIfUnavailable`,
 * `allowUnsandboxedCommands`, `filesystem.denyRead` and `allowRead` (the
 * narrower path applies), `network.allowedDomains`, `strictAllowlist`,
 * `allowLocalBinding`, `allowAppleEvents` and `credentials.envVars`.
 * @see https://code.claude.com/docs/en/settings for `--settings`.
 */
import { mkdir, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { runPaths } from "./run-dir.ts";
import { PRIVATE_ROOTS, REGISTRY_HOSTS, SESSION_TMP_MAX_BYTES, TEMPORARY_ROOTS, agentSettings, sandboxPlaces, sessionTmpDir } from "./session-sandbox.ts";
import type { SandboxPlaces } from "./session-sandbox.ts";

import { TemporaryDirectories } from "../vitest/temp-dirs.ts";

/** Roots made by this test file and removed at teardown. */
const temporary = new TemporaryDirectories();
afterEach(async () => { await temporary.removeAll(); });

/** A run's places as `sandboxPlaces` finds them on a Mac with nodenv. */
const PLACES: SandboxPlaces = {
  realHome: "/Users/someone",
  runReads: ["/runs/r/project", "/runs/r/deck-kit", "/runs/r/framework", "/runs/r/home", "/runs/r/claude-config"],
  agentHome: "/runs/r/home",
  tmpRoot: "/private/tmp/ldk-0123abcd",
  pnpmLocks: "/private/tmp/pnpm-store-operation-locks-501",
  toolchain: [
    "/Users/someone/.nodenv/versions/24.14.0/bin/node",
    "/Users/someone/.nodenv/versions/24.14.0/bin/pnpm",
    "/Users/someone/.nodenv/versions/24.14.0/bin/npm",
    "/Users/someone/.nodenv/versions/24.14.0/lib/node_modules/corepack",
    "/Users/someone/.nodenv/versions/24.14.0/lib/node_modules/npm",
  ],
};

describe("the agent's session sandbox", () => {
  const { sandbox } = agentSettings(PLACES);

  it("is on, stops the session when it cannot start, and never runs a refused command outside it", () => {
    expect(sandbox.enabled).toBe(true);
    expect(sandbox.failIfUnavailable).toBe(true);
    expect(sandbox.allowUnsandboxedCommands).toBe(false);
  });

  it("leaves the session's allow rules deciding which commands run", () => {
    expect(sandbox.autoAllowBashIfSandboxed).toBe(false);
  });

  it("refuses reads of the real home, every user's data, other volumes, apps' data, the system's keychains and the temporary roots, and re-opens only the run's places, the session's temporary root, pnpm's locks and the toolchain", () => {
    expect(sandbox.filesystem.denyRead).toEqual(["/Users/someone", ...PRIVATE_ROOTS, ...TEMPORARY_ROOTS]);
    expect(PRIVATE_ROOTS).toEqual(["/Users", "/Volumes", "/Library/Application Support", "/Library/Keychains"]);
    expect(sandbox.filesystem.allowRead).toEqual([...PLACES.runReads, PLACES.tmpRoot, PLACES.pnpmLocks, ...PLACES.toolchain]);
  });

  it("re-opens nothing under the real home but the toolchain inside one Node version directory", () => {
    const underHome = sandbox.filesystem.allowRead.filter((place) => place.startsWith("/Users/someone/"));
    expect(underHome).toEqual(PLACES.toolchain);
    expect(underHome.every((place) => place.startsWith("/Users/someone/.nodenv/versions/24.14.0/"))).toBe(true);
    expect(underHome).not.toContain("/Users/someone/.nodenv/shims");
  });

  it("lets commands write the run's home, the session's temporary root and pnpm's locks, besides the project it starts in", () => {
    expect(sandbox.filesystem.allowWrite).toEqual(["/runs/r/home", PLACES.tmpRoot, PLACES.pnpmLocks]);
  });

  it("reaches the npm registry only, never a local port, and sends no Apple Event", () => {
    expect(sandbox.network.allowedDomains).toEqual([...REGISTRY_HOSTS]);
    expect(REGISTRY_HOSTS).toEqual(["registry.npmjs.org"]);
    expect(sandbox.network.strictAllowlist).toBe(true);
    expect(sandbox.network.allowLocalBinding).toBe(false);
    expect(sandbox.allowAppleEvents).toBe(false);
  });

  it("unsets both credentials for every command", () => {
    expect(sandbox.credentials.envVars).toEqual([
      { name: "CLAUDE_CODE_OAUTH_TOKEN", mode: "deny" },
      { name: "ANTHROPIC_API_KEY", mode: "deny" },
    ]);
  });
});

describe("where the sandbox finds a run's places", () => {
  /** A run directory laid out as `prepareRun` lays it out, without the install, under the system's temporary directory. */
  async function laidOut(): Promise<ReturnType<typeof runPaths>> {
    const paths = runPaths(join(await temporary.make(join(tmpdir(), "liquideck-sandbox-")), "run"));
    await temporary.reserve(paths.agentTmp);
    for (const place of [paths.project, paths.deckKit, paths.framework, paths.agentHome, paths.agentConfig]) {
      await mkdir(place, { recursive: true });
    }
    return paths;
  }

  it("names every place as the operating system resolves it, and the run's private files are not among the reads", async () => {
    const paths = await laidOut();
    const places = await sandboxPlaces(paths, tmpdir());
    expect(places.runReads).toEqual(await Promise.all([paths.project, paths.deckKit, paths.framework, paths.agentHome, paths.agentConfig].map((place) => realpath(place))));
    expect(places.tmpRoot).toBe(await realpath(paths.agentTmp));
    for (const private_ of [paths.baseline, paths.reader, paths.scoring, paths.record, paths.transcript]) {
      expect(places.runReads).not.toContain(private_);
    }
  });

  it("gives a session a temporary directory short enough for Claude Code to hand to its commands", async () => {
    const paths = await laidOut();
    const places = await sandboxPlaces(paths, tmpdir());
    expect(Buffer.byteLength(sessionTmpDir(places.tmpRoot, 99_999))).toBeLessThanOrEqual(SESSION_TMP_MAX_BYTES);
  });

  it("refuses a temporary root so long that Claude Code would hand commands the one every session shares", async () => {
    const paths = await laidOut();
    const long = join(paths.dir, "a-temporary-root-far-longer-than-forty-four-bytes");
    await mkdir(long, { recursive: true });
    await expect(sandboxPlaces({ ...paths, agentTmp: long }, tmpdir())).rejects.toThrow(/longer than 44 bytes.*every session shares/);
  });
});
