/**
 * Owner-observed install semantics (2026-11-09, Stream Deck 7.6.0): an update
 * keeps installed profiles, including their settings and page count. This SDK
 * double reads real packed profiles and never synthesizes installed evidence
 * from the replacement shell's configuration.
 */
import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { WillAppearEvent } from "@elgato/streamdeck";
import { unzipSync } from "fflate";
import { afterEach, expect, it, vi } from "vitest";

import { connectElgatoSdk, type StreamDeck } from "../../src/elgato.js";
import { readCurrent, readJson, readStatus, type ProfileKey, type PushRequest, type PushResponse } from "../../src/live/live-folder.js";
import { startShell } from "../../src/live/shell.js";
import { pushDeck } from "../../src/live/push.js";
import { KEY_ACTION_UUID } from "../../src/manifest.js";
import { packDeck, type PackDeckResult } from "../../src/pack/pack-deck.js";
import { useTemporaryHome } from "../temporary-home.js";

// Workers, plugin processes and children started here never see the home folder of whoever runs the tests.
useTemporaryHome();

/** Cleanup belongs only to disposable projects and workers created by these tests. */
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const stop of cleanup.splice(0).reverse()) await stop(); });

/** Installed JSON is intentionally untrusted at the adapter boundary. */
interface Placement {
  readonly Settings: Record<string, unknown>;
}
/** The double retains actual profile bytes across plugin updates. */
interface InstalledProfile {
  readonly name: string;
  readonly pages: readonly (readonly { readonly kind: string; readonly where: string; readonly settings: Record<string, unknown> }[])[];
}

/** Read the same profile manifests the app imports, including each action's saved settings. */
async function profile(packed: PackDeckResult): Promise<InstalledProfile> {
  const files = unzipSync(await readFile(join(packed.stageDir, `${packed.profilePath}.streamDeckProfile`)));
  const entry = Object.keys(files).find(path => /^Profiles\/[^/]+\.sdProfile\/manifest.json$/.test(path));
  if (entry === undefined) throw new Error("Packed profile has no manifest.");
  const decode = (path: string): unknown => JSON.parse(new TextDecoder().decode(files[path])) as unknown;
  const manifest = decode(entry) as { Name: string; Pages: { Pages: string[] } };
  return {
    name: manifest.Name,
    pages: manifest.Pages.Pages.map(id => {
      const page = decode(`${entry.slice(0, -"manifest.json".length)}Profiles/${id.toUpperCase()}/manifest.json`) as { Controllers: { Type: string; Actions: Record<string, Placement> | null }[] };
      return page.Controllers.flatMap(controller => Object.entries(controller.Actions ?? {}).map(([where, action]) => ({ kind: controller.Type, where, settings: action.Settings })));
    }),
  };
}

/**
 * Only plugin-owned SDK services exist. Update install retains the old profile
 * and shown page; uninstall removes it, permitting fresh install to switch.
 */
function retainedSdk() {
  let appear: ((event: WillAppearEvent) => void) | undefined;
  let disappear: ((event: { action: { id: string; manifestId: string } }) => void) | undefined;
  let visible: string[] = [];
  let down: ((event: { action: { id: string; manifestId: string } }) => void) | undefined;
  let up: typeof down;
  let installed: InstalledProfile | undefined;
  let shown = 0;
  const images: string[] = [];
  const alerts: string[] = [];
  const deliverAlert = vi.fn((): Promise<void> => Promise.resolve());
  const switchToProfile = vi.fn(() => Promise.resolve());
  const sdk = {
    actions: {
      onWillAppear(listener: (event: WillAppearEvent) => void) { appear = listener; },
      onWillDisappear(listener: typeof disappear) { disappear = listener; },
      onKeyDown(listener: typeof down) { down = listener; }, onKeyUp(listener: typeof up) { up = listener; }, onDialRotate: vi.fn(),
      onDialDown: vi.fn(), onDialUp: vi.fn(), onTouchTap: vi.fn(),
    },
    devices: { onDeviceDidConnect: vi.fn() }, profiles: { switchToProfile },
  };
  return {
    sdk: sdk as unknown as StreamDeck, images, alerts, deliverAlert, switchToProfile,
    get installed() { return installed; },
    get shown() { return shown; },
    install(candidate: InstalledProfile) { if (installed === undefined) { installed = candidate; shown = 0; } },
    uninstall() { installed = undefined; },
    select(candidate: InstalledProfile) { installed = candidate; shown = 0; },
    hide(prefix?: string) {
      for (const id of visible.filter(id => prefix === undefined || id.startsWith(`${prefix}-`))) disappear?.({ action: { id, manifestId: KEY_ACTION_UUID } });
      visible = visible.filter(id => prefix !== undefined && !id.startsWith(`${prefix}-`));
    },
    show(pageIndex: number) { shown = pageIndex; },
    tap(id: string) {
      const event = { action: { id, manifestId: KEY_ACTION_UUID } };
      down?.(event); up?.(event);
    },
    report(prefix = "slot") {
      for (const [index, placement] of (installed?.pages[shown] ?? []).entries()) {
        const [column, row] = placement.where.split(",").map(Number);
        const slot = `${prefix}-${String(index)}`;
        visible.push(slot);
        // Partial SDK actions have no route to a real app, device or connection.
        appear?.({ action: {
          id: slot, manifestId: KEY_ACTION_UUID, controllerType: placement.kind, device: { id: "sentinel" },
          isKey: () => placement.kind === "Keypad", isDial: () => placement.kind === "Encoder",
          setImage: (image: string) => { images.push(image); return Promise.resolve(); },
          setFeedback: () => Promise.resolve(), showAlert: () => { alerts.push(slot); return deliverAlert(); },
        }, payload: { settings: placement.settings, coordinates: { row, column } } } as unknown as WillAppearEvent);
      }
    },
  };
}

/** Make a real standalone deck project, with no inherited user secrets. */
async function project() {
  const root = await mkdtemp(join(tmpdir(), "retained-profile-"));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const fixture = fileURLToPath(new URL("../../../../fixtures/counter-only", import.meta.url));
  await cp(join(fixture, "src"), join(root, "src"), { recursive: true });
  await symlink(join(fixture, "node_modules"), join(root, "node_modules"), "dir");
  await mkdir(join(root, "home"));
  const deckModule = join(root, "src/deck.ts");
  const outDir = join(root, "out");
  const pack = (name = "Sentinel") => packDeck({ deckModule, outDir, profileName: name });
  const sdk = retainedSdk();
  const start = async (packed: PackDeckResult) => {
    const config = JSON.parse(await readFile(join(packed.stageDir, "bin/live.json"), "utf8")) as { folder: string; profileKey: ProfileKey };
    const app = connectElgatoSdk(sdk.sdk, KEY_ACTION_UUID, packed.profilePath, config.profileKey);
    const shell = await startShell(app, { ...config, env: { HOME: join(root, "home") }, log: () => undefined });
    cleanup.push(() => shell.stop());
    return { shell, config };
  };
  return { root, deckModule, outDir, pack, sdk, start };
}

/** Wait for an actual shell acknowledgement, without predicting worker speed. */
async function state(folder: string, expected: "running" | "refused") {
  await expect.poll(async () => (await readStatus(folder))?.state, { timeout: 10_000 }).toBe(expected);
  return readStatus(folder);
}

it("refuses a two-page shell over the retained one-page profile, then runs after uninstall and fresh install", async () => {
  const p = await project();
  const first = await p.pack();
  p.sdk.install(await profile(first));
  const old = await p.start(first);
  p.sdk.report();
  await state(old.config.folder, "running");
  await old.shell.stop();
  const before = p.sdk.images.length;
  await writeFile(p.deckModule, (await readFile(p.deckModule, "utf8")).replace('pages: [page("Home", [at(0, 0, counter())])]', 'pages: [page("Home", [at(0, 0, counter())]), page("Work", [])]'));
  const update = await p.pack();
  p.sdk.install(await profile(update));
  expect(p.sdk.installed?.pages).toHaveLength(1);
  const current = await p.start(update);
  p.sdk.report();
  // A consumed push proves refusal examined these installed settings rather
  // than merely observing the earlier no-slots startup refusal.
  const pushed = await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: current.config.profileKey.name, timeoutMs: 10_000 });
  expect(pushed.code).toBe(1);
  const refused = await state(current.config.folder, "refused");
  // The refusal names incompatible installed slots, not missing ones.
  expect(refused?.reason).toMatch(/no valid physical page index or matching profile layout/);
  expect(refused?.reason).not.toMatch(/No installed slots/);
  expect(refused?.reason).not.toMatch(/uninstall|open /i);
  expect(pushed.message.split("\n")[0]).toBe(refused?.reason);
  expect(pushed.code === 1 ? pushed.installSteps : undefined).toMatch(/Preferences.*Plugins.*uninstall LiquiDeck.*install fresh/);
  expect(p.sdk.images).toHaveLength(before);
  expect(p.sdk.switchToProfile).not.toHaveBeenCalled();
  await current.shell.stop();
  p.sdk.uninstall();
  p.sdk.install(await profile(update));
  expect(p.sdk.installed?.pages).toHaveLength(2);
  const fresh = await p.start(update);
  p.sdk.report();
  await state(fresh.config.folder, "running");
  expect(p.sdk.images.length).toBeGreaterThan(before);
  expect((await readStatus(fresh.config.folder))?.id).toBe(await readCurrent(fresh.config.folder));
}, 30_000);


it.each(["retained renamed profile", "legacy index-only profile"] as const)("refuses %s using installed settings and gives the working recovery", async kind => {
  const p = await project();
  const first = await p.pack("Old name");
  const installed = await profile(first);
  p.sdk.install(kind === "legacy index-only profile" ? {
    ...installed, pages: installed.pages.map(page => page.map(slot => ({ ...slot, settings: { pageIndex: slot.settings["pageIndex"] } }))),
  } : installed);
  const update = await p.pack(kind === "retained renamed profile" ? "New name" : "Old name");
  p.sdk.install(await profile(update));
  expect(p.sdk.installed?.name).toBe("Old name");
  const current = await p.start(update);
  p.sdk.report();
  // A consumed push proves refusal examined these installed settings rather
  // than merely observing the earlier no-slots startup refusal.
  const pushed = await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: current.config.profileKey.name, timeoutMs: 10_000 });
  expect(pushed.code).toBe(1);
  const refused = await state(current.config.folder, "refused");
  // The refusal names incompatible installed slots, not missing ones.
  expect(refused?.reason).toMatch(/no valid physical page index or matching profile layout/);
  expect(refused?.reason).not.toMatch(/No installed slots/);
  expect(refused?.reason).not.toMatch(/uninstall|open /i);
  expect(pushed.code === 1 ? pushed.installSteps : undefined).toMatch(/Preferences.*Plugins.*uninstall LiquiDeck.*install fresh/);
  expect(p.sdk.images).toEqual([]);
  expect(p.sdk.switchToProfile).not.toHaveBeenCalled();
}, 30_000);

it("does not acknowledge running before installed slots arrive, then replaces the startup refusal after the actual mount", async () => {
  const p = await project();
  const packed = await p.pack();
  p.sdk.install(await profile(packed));
  const current = await p.start(packed);
  const refusal = await readStatus(current.config.folder);
  expect(refusal).toMatchObject({ state: "refused", id: await readCurrent(current.config.folder) });
  expect(refusal?.reason).toMatch(/No installed slots/);
  p.sdk.report();
  const running = await state(current.config.folder, "running");
  expect(running?.id).toBe(await readCurrent(current.config.folder));
  expect(p.sdk.images.length).toBeGreaterThan(0);
  // An unchanged request crosses the serialized lifecycle, including work
  // queued during the startup refusal; older outcomes cannot win afterwards.
  expect((await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "Sentinel", timeoutMs: 10_000 })).code).toBe(0);
  expect((await readStatus(current.config.folder))?.state).toBe("running");
}, 30_000);


it("a new shell over an earlier running status refuses until installed slots appear", async () => {
  const p = await project();
  const packed = await p.pack();
  p.sdk.install(await profile(packed));
  const old = await p.start(packed);
  p.sdk.report();
  const prior = await state(old.config.folder, "running");
  await old.shell.stop();
  // The profile is not shown to the new shell, and no push is pending.
  p.sdk.hide();
  expect(await readJson(join(old.config.folder, "request.json"))).toBeUndefined();
  const fresh = await p.start(packed);
  const refusal = await readStatus(fresh.config.folder);
  expect(refusal).toMatchObject({ state: "refused", id: await readCurrent(fresh.config.folder) });
  expect(refusal?.reason).toMatch(/No installed slots/);
  expect((refusal?.at ?? "") > (prior?.at ?? "~")).toBe(true);
  p.sdk.report();
  const running = await state(fresh.config.folder, "running");
  expect(running?.id).toBe(await readCurrent(fresh.config.folder));
}, 30_000);


it("accepts a compatible nonfirst active page without requiring hidden pages to appear", async () => {
  const p = await project();
  await writeFile(p.deckModule, (await readFile(p.deckModule, "utf8")).replace('pages: [page("Home", [at(0, 0, counter())])]', 'pages: [page("Home", []), page("Work", [at(0, 0, counter())])]'));
  const packed = await p.pack();
  p.sdk.install(await profile(packed));
  p.sdk.show(1);
  const current = await p.start(packed);
  p.sdk.report();
  await state(current.config.folder, "running");
  expect(p.sdk.shown).toBe(1);
  expect(p.sdk.images.some(image => Buffer.from(image.split(",")[1] ?? "", "base64").toString().includes(">0<"))).toBe(true);
  p.sdk.hide();
  p.sdk.show(0);
  p.sdk.report();
  expect((await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "Sentinel", timeoutMs: 10_000 })).code).toBe(0);
  expect(p.sdk.switchToProfile).not.toHaveBeenCalled();
}, 30_000);


it.each(["immediately", "after the empty-cache rescan"] as const)("replaces a retained-profile refusal after compatible appearances return %s", async order => {
  const p = await project();
  const oldPack = await p.pack("Retained");
  const retained = await profile(oldPack);
  const packed = await p.pack();
  const compatible = await profile(packed);
  p.sdk.install(compatible);
  const current = await p.start(packed);
  p.sdk.report();
  await state(current.config.folder, "running");
  const before = p.sdk.images.length;
  p.sdk.hide();
  p.sdk.select(retained);
  p.sdk.report();
  const refused = await state(current.config.folder, "refused");
  expect(p.sdk.images).toHaveLength(before);
  p.sdk.hide();
  if (order === "after the empty-cache rescan") {
    // The SDK delivers the last willDisappear and the first willAppear as
    // separate messages; a serialized scan may refuse the empty cache between.
    await expect.poll(async () => (await readStatus(current.config.folder))?.at, { timeout: 10_000 }).not.toBe(refused?.at);
  }
  p.sdk.select(compatible);
  p.sdk.report();
  await state(current.config.folder, "running");
  expect(p.sdk.images.length).toBeGreaterThan(before);
}, 30_000);


it.each(["appear before disappear", "disappear before appear"] as const)("recovers a startup refusal when compatible slots %s", async order => {
  const p = await project();
  const oldPack = await p.pack("Retained");
  const retained = await profile(oldPack);
  const packed = await p.pack();
  const compatible = await profile(packed);
  p.sdk.install(retained);
  const current = await p.start(packed);
  p.sdk.report("old");
  expect((await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "Sentinel", timeoutMs: 10_000 })).code).toBe(1);
  if (order === "disappear before appear") p.sdk.hide("old");
  p.sdk.select(compatible);
  p.sdk.report("fresh");
  if (order === "appear before disappear") {
    // A consumed request proves the mixed cache was actually examined and
    // refused before the final invalid context disappears; timing alone is
    // not evidence that this intermediate state crossed the lifecycle queue.
    expect((await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "Sentinel", timeoutMs: 10_000 })).code).toBe(1);
    p.sdk.hide("old");
  }
  await state(current.config.folder, "running");
  expect(p.sdk.images.length).toBeGreaterThan(0);
  p.sdk.tap("old-0");
  p.sdk.tap("fresh-0");
  // A disappeared retained context cannot press the replacement counter.
  await expect.poll(() => Buffer.from(p.sdk.images.at(-1)?.split(",")[1] ?? "", "base64").toString(), { timeout: 10_000 }).toContain(">1<");
}, 30_000);


it.each(["unchanged", "incompatible"] as const)("freshly refuses each %s push before installed appearances and keeps later mount status current", async kind => {
  const p = await project();
  const packed = await p.pack();
  p.sdk.install(await profile(packed));
  const current = await p.start(packed);
  const initialId = await readCurrent(current.config.folder);
  if (kind === "incompatible") {
    await writeFile(p.deckModule, (await readFile(p.deckModule, "utf8")).replace('pages: [page("Home", [at(0, 0, counter())])]', 'pages: [page("Home", [at(0, 0, counter())]), page("Work", [])]'));
  }
  for (const attempt of [1, 2]) {
    const previous = await readStatus(current.config.folder);
    const pushed = await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "Sentinel", timeoutMs: 10_000 });
    expect(pushed.code, `request ${String(attempt)}: ${pushed.message}`).toBe(1);
    expect(pushed.message).toMatch(kind === "unchanged" ? /No installed slots/ : /adds profile pages/);
    expect(pushed.code === 1 && pushed.installSteps?.includes("If the LiquiDeck profile is missing or retained from an older install:")).toBe(kind === "unchanged");
    expect(pushed.code === 1 ? pushed.installSteps : undefined).toMatch(/Preferences.*Plugins.*uninstall LiquiDeck.*install fresh/);
    expect(pushed.code === 1 ? pushed.installSteps : undefined).toContain(`open '${packed.pluginFile}'`);
    const request = await readJson<PushRequest>(join(current.config.folder, "request.json"));
    expect(await readJson(join(current.config.folder, "response.json"))).toMatchObject({ requestId: request?.requestId, installAdvice: kind === "unchanged" ? "if-missing" : "required" });
    const answer = await readStatus(current.config.folder);
    expect(request).toBeDefined();
    expect(answer?.id).toBe(request?.id);
    expect(answer?.state).toBe("refused");
    expect((answer?.at ?? "") >= (request?.at ?? "~")).toBe(true);
    expect((answer?.at ?? "") > (previous?.at ?? "")).toBe(true);
    expect(await readCurrent(current.config.folder)).toBe(initialId);
    expect(p.sdk.images).toEqual([]);
  }
  // The consumed refusals do not consume compatible activation or let an old
  // incompatible request overwrite the current build's actual first mount.
  p.sdk.report();
  await state(current.config.folder, "running");
  expect((await readStatus(current.config.folder))?.id).toBe(initialId);
  p.sdk.tap("slot-0");
  await expect.poll(() => Buffer.from(p.sdk.images.at(-1)?.split(",")[1] ?? "", "base64").toString(), { timeout: 10_000 }).toContain(">1<");
  expect((await readStatus(current.config.folder))?.state).toBe("running");
  expect(p.sdk.switchToProfile).not.toHaveBeenCalled();
}, 30_000);

it("retains a compatible install request through its no-appearance refusal until the new profile actually appears", async () => {
  const p = await project();
  const packed = await p.pack();
  p.sdk.install(await profile(packed));
  const old = await p.start(packed);
  p.sdk.report();
  await state(old.config.folder, "running");
  const oldId = await readCurrent(old.config.folder);
  await writeFile(p.deckModule, (await readFile(p.deckModule, "utf8")).replace('pages: [page("Home", [at(0, 0, counter())])]', 'pages: [page("Home", [at(0, 0, counter())]), page("Work", [])]'));
  expect((await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "Sentinel", timeoutMs: 10_000 })).code).toBe(1);
  const request = await readJson<PushRequest>(join(old.config.folder, "request.json"));
  const prior = await readStatus(old.config.folder);
  expect(await readCurrent(old.config.folder)).toBe(oldId);
  await old.shell.stop();
  // The refused push packed the new shell/profile but deliberately kept the
  // old pointer. Fresh install supplies that profile only when it appears.
  p.sdk.uninstall();
  p.sdk.install(await profile(packed));
  const fresh = await p.start(packed);
  const refusal = await readStatus(fresh.config.folder);
  expect(refusal?.state).toBe("refused");
  expect(refusal?.id).toBe(request?.id);
  expect(refusal?.reason).toMatch(/No installed slots/);
  expect((refusal?.at ?? "") > (prior?.at ?? "")).toBe(true);
  expect(await readCurrent(fresh.config.folder)).toBe(oldId);
  p.sdk.report();
  await state(fresh.config.folder, "running");
  expect((await readStatus(fresh.config.folder))?.id).toBe(request?.id);
  expect(await readCurrent(fresh.config.folder)).toBe(request?.id);
  expect((await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "Sentinel", timeoutMs: 10_000 })).code).toBe(0);
  expect((await readStatus(fresh.config.folder))?.state).toBe("running");
}, 30_000);

it.each(["missing worker", "changed worker", "empty directory"] as const)("keeps the working profile and identifies damage in the reused candidate (%s)", async damage => {
  const p = await project();
  const packed = await p.pack();
  p.sdk.install(await profile(packed));
  const old = await p.start(packed);
  p.sdk.report();
  await state(old.config.folder, "running");
  const oldId = await readCurrent(old.config.folder);
  await writeFile(p.deckModule, (await readFile(p.deckModule, "utf8")).replace('pages: [page("Home", [at(0, 0, counter())])]', 'pages: [page("Home", [at(0, 0, counter())]), page("Work", [])]'));
  const push = () => pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "Sentinel", timeoutMs: 10_000 });
  const first = await push();
  expect(first.code === 1 ? first.installSteps : undefined).toContain("open ");
  const request = await readJson<PushRequest>(join(old.config.folder, "request.json"));
  if (request === undefined) throw new Error("The first refusal must identify the published candidate.");
  const candidate = join(old.config.folder, request.id);
  const worker = join(candidate, "worker.js");
  const intact = await readFile(worker);
  const altered = 'throw new Error("Damaged worker sentinel");';
  if (damage === "missing worker") await rm(worker);
  if (damage === "changed worker") await writeFile(worker, altered);
  if (damage === "empty directory") {
    await rm(candidate, { recursive: true });
    await mkdir(candidate);
  }
  const inode = (await stat(candidate)).ino;

  // An unusable cached build cannot send a new request, even for an incompatible profile.
  const refused = await push();
  expect(await readJson<PushRequest>(join(old.config.folder, "request.json"))).toEqual(request);
  expect(refused.code).toBe(1);
  expect(refused.message).not.toMatch(/uninstall|^\s*open /im);
  expect(refused).not.toHaveProperty("installSteps");
  expect(refused.message).toContain(`Delete "${candidate}" and push again.`);
  expect(await readCurrent(old.config.folder)).toBe(oldId);
  expect((await stat(candidate)).ino).toBe(inode);
  if (damage === "missing worker") await expect(readFile(worker)).rejects.toMatchObject({ code: "ENOENT" });
  if (damage === "changed worker") expect(await readFile(worker, "utf8")).toBe(altered);
  if (damage === "empty directory") expect(await readdir(candidate)).toEqual([]);

  // Following the printed repair rebuilds the same ID before install is offered.
  await rm(candidate, { recursive: true });
  const repaired = await push();
  expect(repaired.code === 1 ? repaired.installSteps : undefined).toContain("open ");
  expect(repaired.code === 1 ? repaired.installSteps : undefined).toContain(`open '${packed.pluginFile}'`);
  expect(await readFile(worker)).toEqual(intact);
  await old.shell.stop();
  p.sdk.uninstall();
  p.sdk.install(await profile(packed));
  const fresh = await p.start(packed);
  p.sdk.report();
  await expect.poll(() => readStatus(fresh.config.folder), { timeout: 10_000 }).toMatchObject({ id: request.id, state: "running" });
}, 30_000);


it("keeps a mountable but altered candidate away from the installed shell", async () => {
  const p = await project();
  const first = await p.pack();
  p.sdk.install(await profile(first));
  const { config } = await p.start(first);
  p.sdk.report();
  const running = await state(config.folder, "running");
  const deck = await readFile(p.deckModule, "utf8");
  await writeFile(p.deckModule, deck.replace('page("Home"', 'page("Candidate"'));
  const candidateOut = join(p.root, "candidate");
  await packDeck({ deckModule: p.deckModule, outDir: candidateOut, profileName: config.profileKey.name });
  const id = await readCurrent(join(candidateOut, "live"));
  if (id === undefined) throw new Error("The candidate pack must select a build.");
  expect(id).not.toBe(running?.id);
  const directory = join(config.folder, id);
  await cp(join(candidateOut, "live", id), directory, { recursive: true });
  const worker = join(directory, "worker.js");
  const altered = (await readFile(worker, "utf8")) + "\n// Valid JavaScript with bytes outside the build hash.\n";
  await writeFile(worker, altered);

  const push = () => pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: config.profileKey.name, timeoutMs: 3_000 });
  const refused = await push();
  expect(await readCurrent(config.folder)).toBe(running?.id);
  expect(await readJson(join(config.folder, "request.json"))).toBeUndefined();
  expect(await readStatus(config.folder)).toEqual(running);
  expect(refused.code).toBe(1);
  expect(refused.message).toContain('Delete "' + directory + '" and push again.');
  expect(await readFile(worker, "utf8")).toBe(altered);

  await rm(directory, { recursive: true });
  expect((await push()).code).toBe(0);
  expect(await readCurrent(config.folder)).toBe(id);
}, 30_000);

it.each(["rejecting", "pending"] as const)("publishes the refusal without waiting for a %s key alert", async alert => {
  const p = await project();
  const first = await p.pack();
  p.sdk.install(await profile(first));
  const { config } = await p.start(first);
  p.sdk.report();
  const running = await state(config.folder, "running");
  const held = Promise.withResolvers<undefined>();
  p.sdk.deliverAlert.mockImplementation(() => alert === "rejecting" ? Promise.reject(new Error("Alert delivery failed.")) : held.promise);
  try {
    const refusal = await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "Different profile", timeoutMs: 900 });
    expect(p.sdk.deliverAlert).toHaveBeenCalled();
    expect(refusal.code).toBe(1);
    expect(refusal.message).toContain("this change changes the profile name.");
    const request = await readJson<PushRequest>(join(config.folder, "request.json"));
    expect(await readJson<PushResponse>(join(config.folder, "response.json"))).toMatchObject({
      id: request?.id, requestId: request?.requestId, state: "refused", reason: "this change changes the profile name.",
    });
    expect(await readCurrent(config.folder)).toBe(running?.id);
  } finally { held.resolve(undefined); }
}, 30_000);
