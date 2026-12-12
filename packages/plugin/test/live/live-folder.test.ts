/** Live-folder outcomes: push notifications, status reads, atomic pointers, two generations and content identity. */
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it, vi } from "vitest";

import { buildDeck } from "../../src/live/build-deck.js";
import { PROTOCOL, parseShellConfig, parsePushRequest, profileDifference, readCurrent, readStatus, writeCurrent } from "../../src/live/live-folder.js";
import { BuildPruner } from "../../src/live/build-storage.js";
import { useTemporaryHome } from "../temporary-home.js";

// Workers, plugin processes and children started here never see the home folder of whoever runs the tests.
useTemporaryHome();

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
const deckModule = fileURLToPath(new URL("../../../../fixtures/counter-only/src/deck.ts", import.meta.url));

/** Stable publication fields shared by current and legacy producers. */
const publication = { id: "a".repeat(64), at: "2026-12-03T12:00:00.000Z" };

it.each([true, false])("parses a current push with select set to %s", select => {
  const request = { id: publication.id, requestId: "attempt", select };
  expect(parsePushRequest(request)).toEqual({ kind: "current", ...request });
});

it("recognizes the current envelope before build-id validation and without a publication time", () => {
  const request = { id: 42, requestId: "attempt", select: false };
  expect(parsePushRequest(request)).toEqual({ kind: "current", ...request });
});

it.each([publication, { ...publication, requestId: null }])("parses a legacy push without a string request identity", raw => {
  expect(parsePushRequest(raw)).toEqual({ kind: "legacy", ...publication });
});

it.each([
  ["an absent file", undefined],
  ["a null record", null],
  ["a primitive", "attempt"],
  ["an empty record", {}],
  ["a legacy record without a build id", { at: publication.at }],
  ["a legacy record without a string publication time", { id: publication.id, at: 42 }],
  ["an empty request identity", { ...publication, requestId: "", select: false }],
  ["a missing selection flag", { ...publication, requestId: "attempt" }],
  ["a non-boolean selection flag", { ...publication, requestId: "attempt", select: "false" }],
])("ignores %s when classifying push requests", (_label, raw) => {
  expect(parsePushRequest(raw)).toBeUndefined();
});

it("reports absent status before publication and propagates a broken folder path", async () => {
  const folder = await mkdtemp(join(tmpdir(), "live-status-"));
  roots.push(folder);
  expect(await readStatus(folder)).toBeUndefined();
  const file = join(folder, "plain-file");
  await writeFile(file, "");
  await expect(readStatus(file)).rejects.toMatchObject({ code: "ENOTDIR" });
});

it("publishes a complete content-addressed build and does nothing when current already names it", async () => {
  const outDir = await mkdtemp(join(tmpdir(), "live-folder-"));
  roots.push(outDir);
  const first = await buildDeck({ deckModule, outDir, profileName: "Counter" });
  const second = await buildDeck({ deckModule, outDir, profileName: "Counter" });
  expect(second.id).toBe(first.id);
  expect(first.id).toMatch(/^[a-f0-9]{64}$/);
  expect(JSON.parse(await readFile(join(first.folder, first.id, "build.json"), "utf8"))).toEqual({ protocol: PROTOCOL, profileKey: { deviceType: 13, pageCount: 1, name: "Counter" } });
  expect(await writeCurrent(first.folder, first.id)).toBe(true);
  expect(await writeCurrent(first.folder, second.id)).toBe(false);
  expect(await readCurrent(first.folder)).toBe(first.id);
  expect((await readdir(first.folder)).filter((file) => file.endsWith(".tmp"))).toEqual([]);
  await first.release();
  await second.release();
});

it("readers see only whole ids during replacement, and pruning retains current and its predecessor", async () => {
  const outDir = await mkdtemp(join(tmpdir(), "live-atomic-"));
  roots.push(outDir);
  const builds = [];
  for (const profileName of ["One", "Two", "Three"]) builds.push(await buildDeck({ deckModule, outDir, profileName }));
  const [one, two, three] = builds;
  if (one === undefined || two === undefined || three === undefined) throw new Error("Three builds required");
  await writeCurrent(one.folder, one.id);
  const observed = await Promise.all([writeCurrent(one.folder, two.id), ...Array.from({ length: 40 }, () => readCurrent(one.folder))]);
  expect(observed.slice(1).every((id) => id === one.id || id === two.id)).toBe(true);
  await writeCurrent(one.folder, three.id);
  for (const built of builds) await built.release();
  // These three ids represent accepted history: only the oldest is obsolete.
  // Other complete publications cannot be inferred obsolete from an inventory.
  const pruner = new BuildPruner(one.folder);
  expect(await pruner.prune([one.id])).toEqual([one.id]);
  expect((await readdir(one.folder)).filter((file) => /^[a-f0-9]{64}$/.test(file)).sort()).toEqual([two.id, three.id].sort());
});


it("reads only the fields that establish a legacy or invalid push request", () => {
  const read = vi.fn((field: string) => {
    switch (field) {
      case "requestId": return undefined;
      case "id": return publication.id;
      case "at": return publication.at;
      default: throw new Error("Unexpected field " + field);
    }
  });
  const legacy = new Proxy({}, { get: (_value, field) => read(String(field)) });
  expect(parsePushRequest(legacy)).toEqual({ kind: "legacy", ...publication });
  expect(read.mock.calls).toEqual([["requestId"], ["id"], ["at"]]);
  const invalid = { requestId: "", get id(): never { throw new Error("An empty request identity needs no build id."); } };
  expect(parsePushRequest(invalid)).toBeUndefined();
});

it("reads each layout field once and stops at the first applicable difference", () => {
  const key = { deviceType: 1, name: "Counter", pageCount: 2 };
  const getters = vi.fn((field: keyof typeof key) => key[field]);
  const installed = {
    get deviceType() { return Number(getters("deviceType")); },
    get name() { return String(getters("name")); },
    get pageCount() { return Number(getters("pageCount")); },
  };
  expect(profileDifference(installed, { ...key, pageCount: 3 })).toBe("this change adds profile pages");
  expect(getters.mock.calls).toEqual([["deviceType"], ["name"], ["pageCount"]]);
  getters.mockClear();
  expect(profileDifference(installed, { ...key, deviceType: 2 })).toBe("this change targets another device");
  expect(getters.mock.calls).toEqual([["deviceType"]]);
});


it("does not read legacy publication time for a current request", () => {
  const request = { id: publication.id, requestId: "attempt", select: true, get at(): never { throw new Error("Read legacy publication time."); } };
  expect(parsePushRequest(request)).toEqual({ kind: "current", id: publication.id, requestId: "attempt", select: true });
});

it("reports malformed shell settings without reading the profile again", () => {
  const read = vi.fn(() => "not a device");
  const profileKey = {
    get deviceType() { return read(); },
    get pageCount(): never { throw new Error("Read an unused page count."); },
  };
  expect(() => parseShellConfig({ folder: "/live", profileKey })).toThrow(/bin\/live\.json.*profileKey.*pack and install the deck again/);
  expect(read).toHaveBeenCalledTimes(1);
});
