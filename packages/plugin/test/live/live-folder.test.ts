/** Live-folder outcomes: push notifications, status reads, atomic pointers, two generations and content identity. */
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it, vi } from "vitest";

import { buildDeck } from "../../src/live/build-deck.js";
import { PROTOCOL, parsePushOutcome, parsePushRequest, readCurrent, readStatus, writeCurrent } from "../../src/live/live-folder.js";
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
  const request = { ...publication, requestId: "attempt", select };
  expect(parsePushRequest(request)).toEqual({ kind: "current", ...request });
});

it("recognizes the current envelope before build-id validation and without a publication time", () => {
  const request = { id: 42, requestId: "attempt", select: false };
  expect(parsePushRequest(request)).toEqual({ kind: "current", ...request, at: undefined });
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

it("parses only own data fields and looks up each field once", () => {
  const record = { ...publication, requestId: "attempt", protocol: 13, state: "refused", reason: "bad deck", installAdvice: "required" };
  const snapshot = vi.spyOn(Object, "getOwnPropertyDescriptor");
  try {
    const result = parsePushOutcome(record);
    const keys = snapshot.mock.calls.filter(([target]) => target === record).map(([, key]) => key);
    expect(keys).toEqual(["id", "requestId", "protocol", "state", "reason", "installAdvice"]);
    expect(result).toMatchObject({ requestId: "attempt", reason: "bad deck", installAdvice: "required" });
    expect(result).not.toBe(record);
  } finally { snapshot.mockRestore(); }
});

it.each(["id", "requestId", "protocol", "state", "reason", "installAdvice"] as const)("ignores an inherited %s accessor in both the input and the parsed outcome", key => {
  const record = { id: publication.id, protocol: 13, state: "refused" };
  const previous = Object.getOwnPropertyDescriptor(Object.prototype, key);
  let calls = 0;
  let value: unknown;
  try {
    Object.defineProperty(Object.prototype, key, {
      configurable: true,
      get: () => { calls += 1; return "required"; },
      set: () => { calls += 1; },
    });
    value = parsePushOutcome(record)?.[key];
  } finally {
    if (previous === undefined) Reflect.deleteProperty(Object.prototype, key);
    else Object.defineProperty(Object.prototype, key, previous);
  }
  expect(calls).toBe(0);
  expect(value).toBe(Object.getOwnPropertyDescriptor(record, key)?.value);
});

it("ignores accessors and rejects even revoked proxies without invoking caller code", () => {
  const trap = vi.fn((): never => { throw new Error("caller code"); });
  const accessor = Object.defineProperty({ ...publication, state: "refused", protocol: 13 }, "requestId", { get: trap });
  const disguised = new Proxy(accessor, { get: trap, getOwnPropertyDescriptor: trap, getPrototypeOf: trap, ownKeys: trap });
  const revoked = Proxy.revocable(accessor, {});
  revoked.revoke();
  for (const record of [accessor, disguised, revoked.proxy]) expect(parsePushOutcome(record)?.requestId).toBeUndefined();
  expect(trap).not.toHaveBeenCalled();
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
