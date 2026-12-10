/** A mounted deck uses only current-format files, including when it prepares diagnostics. */
import { mkdir, mkdtemp, open, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { STREAM_DECK_PLUS_XL, at, defineDeck, defineKeptSource, defineSource, key, liveWorld, mountDeck, page } from "@liquideck/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { storeSecret, userSecrets } from "../src/user-secrets.js";

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, open: vi.fn(actual.open), readFile: vi.fn(actual.readFile) };
});

let home: string;

beforeEach(async () => {
  vi.clearAllMocks();
  home = await mkdtemp(join(tmpdir(), "liquideck-log-home-"));
  vi.stubEnv("HOME", home);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});

it.each(["legacy only", "replaced during upgrade"])("never reads the legacy file when %s", async (scenario) => {
  const name = "apiToken";
  const current = "fixture-current-token";
  const folder = join(home, ".config", "liquideck", "secrets");
  const legacyFile = join(folder, name);
  await mkdir(folder, { recursive: true });
  await writeFile(legacyFile, "fixture-legacy-token", { mode: 0o600 });
  const replaced = scenario === "replaced during upgrade";
  if (replaced) {
    await storeSecret(name, current);
  }

  // A malformed kept record exercises the mount's diagnostic path as well as lookup for a fetch.
  const kept = defineKeptSource({ name: "kept", shape: { n: "integer" }, initial: { n: 0 } });
  const received: string[] = [];
  const source = defineSource({ name: "source", cadenceMs: 1_000, secrets: [name], shape: {}, fetch: ({ secrets }) => {
    received.push(secrets.apiToken);
    return Promise.resolve({});
  } });
  const lines: string[] = [];
  const view = key({ read: (view) => {
    view.data(source);
    return view.data(kept);
  }, show: () => null });
  const world = liveWorld({ secrets: userSecrets, kept: {
    read: () => Promise.resolve(JSON.stringify({ n: "not an integer" })),
    write: () => Promise.resolve(),
  } });
  const deck = mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, view)])] }), {
    at: new Date(0), world, log: (line) => { lines.push(line); },
  });
  try {
    await expect.poll(() => lines.join("\n")).toContain("kept:");
    if (replaced) {
      await expect.poll(() => received).toEqual([current]);
    } else {
      await expect.poll(() => lines.join("\n")).toContain("pbpaste | pnpm exec liquideck-secrets set apiToken");
      expect(received).toEqual([]);
    }
    const opened = vi.mocked(open).mock.calls.map(([path]) => path);
    expect(opened).toContain(join(folder, "v1-617069546f6b656e"));
    expect(opened).not.toContain(legacyFile);
    expect(vi.mocked(readFile).mock.calls.map(([path]) => path)).not.toContain(legacyFile);
  } finally {
    deck.stop();
  }
});
