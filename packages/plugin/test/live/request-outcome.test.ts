/** Push responses belong to one exact request; mounted status cannot answer a different producer attempt. */
import { execFileSync, spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it, vi } from "vitest";

import { buildDeck } from "../../src/live/build-deck.js";
import { PROTOCOL, readCurrent, readJson, writeJson, type PushRequest } from "../../src/live/live-folder.js";
import { pushDeck } from "../../src/live/push.js";
import { useTemporaryHome } from "../temporary-home.js";

// Workers, plugin processes and children started here never see the home folder of whoever runs the tests.
useTemporaryHome();

/** Publish synthetic shell records after request publication, before the producer starts polling. */
const outcomeGate = vi.hoisted<{ publish: (folder: string, request: PushRequest) => Promise<void>; selected?: (folder: string) => Promise<void>; read?: () => void | Promise<void> }>(() => ({ publish: () => Promise.resolve() }));
vi.mock("node:fs/promises", async importOriginal => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    async readFile(...args: Parameters<typeof actual.readFile>) {
      if (typeof args[0] === "string" && args[0].endsWith("/response.json")) await outcomeGate.read?.();
      return actual.readFile(...args);
    },
    async rename(...args: Parameters<typeof actual.rename>) {
      await actual.rename(...args);
      const path = String(args[1]);
      if (path.endsWith("/request.json")) {
        const request = JSON.parse(await actual.readFile(path, "utf8")) as PushRequest;
        await outcomeGate.publish(path.slice(0, -"/request.json".length), request);
      }
      if (path.endsWith("/current")) await outcomeGate.selected?.(path.slice(0, -"/current".length));
    },
  };
});

/** Only disposable projects created by these tests are removed. */
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  outcomeGate.publish = () => Promise.resolve();
  delete outcomeGate.read;
  delete outcomeGate.selected;
  for (const stop of cleanup.splice(0).reverse()) await stop();
});

it("reports an overlapping push as busy while the first producer has not read its answer", async () => {
  const p = await project();
  await mkdir(join(p.built.folder, ".push-claim"));
  let release!: () => void;
  let published!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const ready = new Promise<void>(resolve => { published = resolve; });
  outcomeGate.selected = async folder => {
    const request = await readJson<PushRequest>(join(folder, "request.json"));
    if (request === undefined) throw new Error("Selection must have a request.");
    await writeJson(join(folder, "response.json"), { id: request.id, requestId: request.requestId, at: request.at, state: "running", protocol: PROTOCOL, profileKey: p.built.profileKey });
    published(); await held;
  };
  const first = pushDeck({ ...p.options, timeoutMs: 500 });
  try {
    await ready;
    const second = await pushDeck(p.options);
    expect(second.code).toBe(3);
    expect(second.message).toMatch(/busy/i);
    expect(second.message).toContain(String(process.pid));
    expect(second.message).toContain(join(p.built.folder, ".push-claim"));
    expect(second.message).toMatch(/if no push is running.*remove.*retry/i);
  } finally { release(); }
  expect((await first).code).toBe(0);
});

it("reclaims the claim of a terminated producer", async () => {
  const p = await project();
  const home = join(p.root, "home");
  await mkdir(home);
  const cli = fileURLToPath(new URL("../../dist/cli.js", import.meta.url));
  const child = spawn(process.execPath, [cli, "push", p.options.deckModule, "--out", p.root, "--timeout", "30"], {
    cwd: p.root, env: { HOME: home, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" }, stdio: "ignore",
  });
  if (child.pid === undefined) throw new Error("The producer process did not start.");
  const exited = new Promise<void>(resolve => { child.once("exit", () => { resolve(); }); });
  const claim = join(p.built.folder, ".push-claim");
  try {
    await expect.poll(async () => (await readdir(claim).catch(() => [])).some(name => name.startsWith(`owner-${String(child.pid)}-`)), { timeout: 10_000 }).toBe(true);
  } finally { child.kill("SIGKILL"); await exited; }
  outcomeGate.publish = (folder, request) => writeJson(join(folder, "response.json"), { ...request, state: "running", protocol: PROTOCOL, profileKey: p.built.profileKey });
  expect((await pushDeck(p.options)).code).toBe(0);
});

it("treats a producer that cannot be signalled as alive", async () => {
  const p = await project();
  const claim = join(p.built.folder, ".push-claim");
  await mkdir(claim);
  await writeFile(join(claim, `owner-${String(process.pid)}-sentinel`), "");
  vi.spyOn(process, "kill").mockImplementation(() => { throw Object.assign(new Error("denied"), { code: "EPERM" }); });
  const result = await pushDeck(p.options);
  expect(result.code).toBe(3);
  expect(result.message).toContain(String(process.pid));
  expect(result.message).toMatch(/if no push is running.*remove.*retry/i);
  expect(await readdir(claim)).toEqual([`owner-${String(process.pid)}-sentinel`]);
});

it("reclaims an empty claim left after its owner exits", async () => {
  const p = await project();
  await mkdir(join(p.built.folder, ".push-claim"));
  outcomeGate.publish = (folder, request) => writeJson(join(folder, "response.json"), { ...request, state: "running", protocol: PROTOCOL, profileKey: p.built.profileKey });
  expect((await pushDeck(p.options)).code).toBe(0);
});

it.each(["directory", "file"] as const)("does not guess the owner of an unrecognized claim %s", async kind => {
  const p = await project();
  const claim = join(p.built.folder, ".push-claim");
  if (kind === "directory") { await mkdir(claim); await writeFile(join(claim, "unknown"), ""); }
  else await writeFile(claim, "unknown");
  const result = await pushDeck(p.options);
  expect(result.code).toBe(3);
  expect(result.message).toContain(claim);
  expect(result.message).toMatch(/remove/i);
});

it.each(["replaced", "removed"] as const)("preserves a successful result when the claim is %s before release", async kind => {
  const p = await project();
  const claim = join(p.built.folder, ".push-claim");
  outcomeGate.selected = async folder => {
    const request = await readJson<PushRequest>(join(folder, "request.json"));
    if (request === undefined) throw new Error("Selection must have a request.");
    await writeJson(join(folder, "response.json"), { ...request, state: "running", protocol: PROTOCOL, profileKey: p.built.profileKey });
    await rm(claim, { recursive: true });
    if (kind === "replaced") {
      await mkdir(claim);
      await writeFile(join(claim, `owner-${String(process.pid)}-replacement`), "");
    }
  };
  expect((await pushDeck(p.options)).code).toBe(0);
  if (kind === "replaced") expect(await readdir(claim)).toEqual([`owner-${String(process.pid)}-replacement`]);
});

it("requires the current wire version", () => {
  expect(PROTOCOL).toBe(13);
});

it("selects a build for an installed protocol 13 shell and accepts its matching answer", async () => {
  const p = await project();
  const { folder, id, profileKey } = p.built;
  await writeJson(join(folder, "status.json"), { id, state: "running", protocol: 13, profileKey, at: new Date(0).toISOString() });
  outcomeGate.selected = async selectedFolder => {
    const request = await readJson<PushRequest>(join(selectedFolder, "request.json"));
    if (!request?.select) throw new Error("The shell needs a selecting request.");
    await writeJson(join(selectedFolder, "response.json"), { id: request.id, requestId: request.requestId, at: request.at, state: "running", protocol: 13, profileKey });
  };
  expect(await pushDeck(p.options)).toEqual({ code: 0, message: `Running deck ${id}.` });
  expect(await readCurrent(folder)).toBe(id);
});

it("diagnoses a protocol 11 shell that answers through mount status", async () => {
  const p = await project();
  await writeJson(join(p.built.folder, "status.json"), { id: p.built.id, state: "running", protocol: 11, profileKey: p.built.profileKey, at: new Date(0).toISOString() });
  outcomeGate.publish = (folder, request) => writeJson(join(folder, "status.json"), { id: request.id, state: "refused", protocol: 11, profileKey: p.built.profileKey, at: request.at });
  const result = await pushDeck(p.options);
  expect(result.code).toBe(1);
  expect(result).toEqual({ code: 1, message: "", note: "The installed shell replied using an older protocol." });
});

it("honours the timeout when the wall clock moves backwards during polling", async () => {
  const p = await project();
  const realNow = Date.now.bind(Date);
  let rollback = false;
  vi.spyOn(Date, "now").mockImplementation(() => realNow() - (rollback ? 60_000 : 0));
  let restore: ReturnType<typeof setTimeout> | undefined;
  let started = 0;
  outcomeGate.read = () => {
    if (restore !== undefined) return;
    started = performance.now();
    rollback = true;
    restore = setTimeout(() => { rollback = false; }, 400);
  };
  try {
    expect((await pushDeck(p.options)).code).toBe(2);
    expect(performance.now() - started).toBeLessThan(350);
  } finally { clearTimeout(restore); }
});

it("accepts its matching response when the shell's wall clock moves backwards", async () => {
  const p = await project();
  outcomeGate.publish = (folder, request) => writeJson(join(folder, "response.json"), {
    id: request.id, requestId: request.requestId, at: new Date(0).toISOString(),
    state: "running", protocol: PROTOCOL, profileKey: p.built.profileKey,
  });
  expect((await pushDeck(p.options)).code).toBe(0);
});

it("waits for an answer while its controlled monotonic clock is paused", async () => {
  const p = await project();
  const ready = Promise.withResolvers<PushRequest>();
  vi.useFakeTimers({ toFake: ["performance"] });
  outcomeGate.selected = async folder => {
    const request = await readJson<PushRequest>(join(folder, "request.json"));
    if (request === undefined) throw new Error("Selection must have a request.");
    ready.resolve(request);
  };
  try {
    const pushing = pushDeck(p.options);
    const request = await ready.promise;
    await new Promise(resolve => setTimeout(resolve, 250));
    await writeJson(join(p.built.folder, "response.json"), {
      id: request.id, requestId: request.requestId, at: request.at,
      state: "running", protocol: PROTOCOL, profileKey: p.built.profileKey,
    });
    expect((await pushing).code).toBe(0);
  } finally { vi.useRealTimers(); }
});

it("makes the request visible before selecting a new build", async () => {
  const p = await project();
  let selectedAtRequest: string | undefined;
  outcomeGate.publish = async (folder, request) => {
    selectedAtRequest = await readCurrent(folder);
    await writeJson(join(folder, "response.json"), { id: request.id, requestId: request.requestId, at: request.at, state: "running", protocol: PROTOCOL, profileKey: p.built.profileKey });
  };
  expect((await pushDeck(p.options)).code).toBe(0);
  expect(selectedAtRequest).toBeUndefined();
  expect(await readCurrent(p.built.folder)).toBe(p.built.id);
});

it("returns an already published response when selection finishes after the budget", async () => {
  const p = await project();
  outcomeGate.selected = async folder => {
    const request = await readJson<PushRequest>(join(folder, "request.json"));
    if (request === undefined) throw new Error("Selection must have a request.");
    await writeJson(join(folder, "response.json"), { id: request.id, requestId: request.requestId, at: request.at, state: "running", protocol: PROTOCOL, profileKey: p.built.profileKey });
    await new Promise(resolve => setTimeout(resolve, 150));
  };
  expect((await pushDeck(p.options)).code).toBe(0);
});

/** The producer builds real code and recovery artifacts; its shell replies remain controlled data. */
async function project(outputFolder?: string) {
  const temporary = fileURLToPath(new URL("../../../../temp/", import.meta.url));
  await mkdir(temporary, { recursive: true });
  const root = await mkdtemp(join(temporary, "request-outcome-"));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "package.json"), JSON.stringify({ name: "Counter", type: "module" }));
  const deckModule = fileURLToPath(new URL("../../../../fixtures/counter-only/src/deck.ts", import.meta.url));
  const options = { deckModule, outDir: outputFolder === undefined ? root : join(root, outputFolder), profileName: "Counter", timeoutMs: 100 };
  const built = await buildDeck(options);
  cleanup.push(built.release);
  return { root, built, options };
}

/** A mount may recover after refusal; this deliberately fresh record must never impersonate the request's outcome. */
async function mounted(p: Awaited<ReturnType<typeof project>>, request: PushRequest): Promise<void> {
  await writeJson(join(p.built.folder, "status.json"), { id: request.id, state: "running", protocol: PROTOCOL, profileKey: p.built.profileKey, at: request.at });
}

it.each(["different build", "different request", "missing outcome", "unsupported outcome"] as const)("does not accept a %s response even when mounted status freshly matches the build", async kind => {
  const p = await project();
  outcomeGate.publish = async (folder, request) => {
    await mounted(p, request);
    if (kind !== "missing outcome") {
      await writeJson(join(folder, "response.json"), {
        id: kind === "different build" ? "f".repeat(64) : request.id,
        requestId: kind === "different request" ? "another-request" : request.requestId,
        at: request.at,
        state: kind === "unsupported outcome" ? "running" : "refused", reason: "SENTINEL_REQUEST_REFUSAL", protocol: kind === "unsupported outcome" ? 1 : PROTOCOL, profileKey: p.built.profileKey,
      });
    }
  };
  const result = await pushDeck(p.options);
  expect(result.code).toBe(2);
  expect(result.message).toContain("No shell answered");
  expect(result.message).not.toMatch(/^\s*open /m);
});

it("returns the exact request's refusal over a later running mount and keeps one bounded response across fresh same-build requests", async () => {
  const p = await project();
  let sequence = 0;
  const requests: PushRequest[] = [];
  outcomeGate.publish = async (folder, request) => {
    requests.push(request);
    sequence += 1;
    await mounted(p, request);
    // The second request sees only its predecessor's response. The third
    // receives fresh success, proving that refusal has no authority over it.
    if (sequence === 2) return;
    await writeJson(join(folder, "response.json"), { id: request.id, requestId: request.requestId, at: request.at, state: sequence === 1 ? "refused" : "running", reason: "  SENTINEL_REQUEST_REFUSAL\t ", protocol: PROTOCOL, profileKey: p.built.profileKey });
  };
  const refused = await pushDeck(p.options);
  expect(refused.code).toBe(1);
  // An older same-protocol shell's diagnostic is relayed verbatim, including indentation.
  expect(refused.message).toBe("  SENTINEL_REQUEST_REFUSAL\t ");
  expect((await pushDeck(p.options)).code).toBe(2);
  expect((await pushDeck(p.options)).code).toBe(0);
  expect(requests).toHaveLength(3);
  expect(new Set(requests.map(request => request.id))).toEqual(new Set([p.built.id]));
  expect(new Set(requests.map(request => request.requestId)).size).toBe(3);
  expect(await readJson(join(p.built.folder, "response.json"))).toMatchObject({ id: p.built.id, requestId: requests[2]?.requestId, at: requests[2]?.at, state: "running" });
  expect((await readdir(p.built.folder)).filter(path => path.startsWith("response"))).toEqual(["response.json"]);
});

it.each([undefined, "", " \t \n"])("relays any shell diagnostic without adding recovery text for a reason of %j", async reason => {
  const p = await project();
  outcomeGate.publish = (folder, request) => writeJson(join(folder, "response.json"), {
    ...request, state: "refused", protocol: PROTOCOL, profileKey: p.built.profileKey, reason,
  });
  const result = await pushDeck(p.options);
  expect(result.code).toBe(1);
  expect(result.message).toBe(reason ?? "");
});

it.each([13, 14])("prints the fresh-install command from an exact protocol %i install decision", async protocol => {
  const p = await project();
  const installedProfile = { ...p.built.profileKey, pageCount: p.built.profileKey.pageCount + 1 };
  outcomeGate.publish = (folder, request) => writeJson(join(folder, "response.json"), {
    ...request, state: "refused", protocol, profileKey: installedProfile,
    installAdvice: "required", reason: "this change removes profile pages.",
  });
  const result = await pushDeck(p.options);
  expect(result.code).toBe(1);
  expect(result.message).toContain("this change removes profile pages");
  expect(result.code === 1 ? result.installSteps : undefined).toMatch(/Preferences.*Plugins.*uninstall LiquiDeck.*install fresh/);
  expect(result.code === 1 ? result.installSteps : undefined).toContain(`open '${join(p.root, "com.liquideck.plugin.streamDeckPlugin")}'`);
});

it.each(["Deck $HOME", `Deck 'single" double`])("opens the exact archive from the recovery command for %s", async outputFolder => {
  const p = await project(outputFolder);
  const installedProfile = { ...p.built.profileKey, pageCount: p.built.profileKey.pageCount + 1 };
  outcomeGate.publish = (folder, request) => writeJson(join(folder, "response.json"), {
    ...request, state: "refused", protocol: PROTOCOL, profileKey: installedProfile, installAdvice: "required", reason: "this change removes profile pages.",
  });
  const result = await pushDeck(p.options);
  const archive = join(p.options.outDir, "com.liquideck.plugin.streamDeckPlugin");
  expect((await readFile(archive)).subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  expect(result.code).toBe(1);
  const commands = (result.code === 1 ? result.installSteps ?? "" : "").split("\n").filter(line => line.trimStart().startsWith("open "));
  expect(commands).toHaveLength(1);
  // The function records argv as NUL-terminated strings. An empty search path
  // also prevents the shell from finding the machine's `open` executable.
  const recorded = execFileSync("/bin/sh", ["-c", `open() { printf '%s\\000' "$@"; }\n${commands.join("\n")}`], {
    env: { HOME: p.root, PATH: "" }, encoding: "utf8",
  });
  expect(recorded).toBe(`${archive}\0`);
});

/** Earlier shells could append a redraw failure to the refusal on the same line. */
const legacySlotDiagnostic = "The installed slot has no valid physical page index or matching profile layout; the deck needs a reinstall.";
const legacyInstallInstructions = "In Stream Deck Preferences → Plugins, uninstall LiquiDeck (removes its profiles), then install fresh.";
const legacySlotRefusal = `${legacySlotDiagnostic} ${legacyInstallInstructions}`;
const legacyRedrawDiagnostic = "The previous deck's redraw could not be confirmed:  sentinel\t ";

it("keeps a legacy slot sentence with an appended redraw as diagnostic text", async () => {
  const p = await project("Deck $HOME");
  const archive = join(p.options.outDir, "com.liquideck.plugin.streamDeckPlugin");
  const redraw = legacyRedrawDiagnostic;
  const reason = [legacySlotRefusal, redraw].filter(Boolean).join(" ");
  outcomeGate.publish = (folder, request) => writeJson(join(folder, "response.json"), {
    ...request, state: "refused", protocol: PROTOCOL, profileKey: p.built.profileKey, reason,
  });
  const result = await pushDeck(p.options);
  expect(result.code).toBe(1);
  expect(result).toEqual({ code: 1, message: reason });
  expect((await readFile(archive)).subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
});

it("keeps fresh install conditional for a structured missing-slots reply", async () => {
  const p = await project();
  const diagnostic = "No installed slots have appeared; the installed profile cannot be confirmed. Select the LiquiDeck profile.";
  const reason = diagnostic;
  outcomeGate.publish = (folder, request) => writeJson(join(folder, "response.json"), {
    ...request, state: "refused", protocol: PROTOCOL, profileKey: p.built.profileKey, reason, installAdvice: "if-missing",
  });
  const archive = join(p.options.outDir, "com.liquideck.plugin.streamDeckPlugin");
  expect(await pushDeck(p.options)).toEqual({
    code: 1, message: diagnostic,
    installSteps: `If the LiquiDeck profile is missing or retained from an older install:\n${legacyInstallInstructions}\n  open '${archive}'`,
  });
});

it.each([
  ["the bare slot diagnostic", legacySlotDiagnostic],
  ["a quoted slot diagnostic", `${legacySlotDiagnostic}\nThe worker was reading an archived profile report.`],
  ["the complete wording followed by an unrelated diagnostic", `${legacySlotRefusal}\nThe worker was reading an archived profile report.`],
] as const)("relays %s without adding install advice when the reply has no decision", async (_format, reason) => {
  const p = await project();
  outcomeGate.publish = (folder, request) => writeJson(join(folder, "response.json"), {
    ...request, state: "refused", protocol: PROTOCOL, profileKey: p.built.profileKey, reason,
  });
  expect(await pushDeck(p.options)).toEqual({ code: 1, message: reason });
});

it("relays even the exact legacy wording when the reply explicitly carries no install advice", async () => {
  const p = await project();
  outcomeGate.publish = (folder, request) => writeJson(join(folder, "response.json"), {
    ...request, state: "refused", protocol: PROTOCOL, profileKey: p.built.profileKey, reason: legacySlotRefusal, installAdvice: "none",
  });
  expect(await pushDeck(p.options)).toEqual({ code: 1, message: legacySlotRefusal });
});

it.each(["exact response", "legacy mount status"] as const)("keeps both failures and withholds uninstall when packing fails after %s", async outcome => {
  const p = await project();
  const archive = join(p.options.outDir, "com.liquideck.plugin.streamDeckPlugin");
  await mkdir(archive);
  const protocol = outcome === "exact response" ? PROTOCOL : PROTOCOL - 1;
  await writeJson(join(p.built.folder, "status.json"), { id: p.built.id, state: "running", protocol, profileKey: p.built.profileKey, at: new Date(0).toISOString() });
  outcomeGate.publish = (folder, request) => writeJson(join(folder, outcome === "exact response" ? "response.json" : "status.json"), {
    ...request, state: "refused", protocol, profileKey: p.built.profileKey, reason: `${legacySlotRefusal} ${legacyRedrawDiagnostic}`,
  });
  const result = await pushDeck(p.options);
  expect(result.code).toBe(1);
  if (outcome === "legacy mount status") {
    expect(result).toEqual({ code: 1, message: legacySlotRefusal + " " + legacyRedrawDiagnostic, note: "The installed shell replied using an older protocol." });
    return;
  }
  expect(result.message.startsWith(`${legacySlotRefusal} ${legacyRedrawDiagnostic}\n`)).toBe(true);
  expect(result.message).toContain("EISDIR");
  expect(result.message).toContain(archive);
  expect(result).not.toHaveProperty("installSteps");
});

it.each([
  ["malformed protocol", "invalid protocol metadata"],
  ["malformed profile", "invalid profile metadata"],
  ["invalid JSON", "invalid JSON in build.json"],
  ["missing record", "missing build.json"],
  ["different profile", "different profile metadata"],
  ["different protocol", "different protocol metadata"],
] as const)("reports %s from the published build after the installed shell's refusal", async (damage, diagnostic) => {
  const p = await project();
  const reason = "  This build uses another protocol; the deck needs a reinstall.\t ";
  const metadata = join(p.built.folder, p.built.id, "build.json");
  await writeJson(join(p.built.folder, "status.json"), { id: p.built.id, state: "running", protocol: PROTOCOL, profileKey: p.built.profileKey, at: new Date(0).toISOString() });
  outcomeGate.publish = async (folder, request) => {
    // The CLI and installed shell can disagree about what the refusal means.
    // The published record is independent of the shell’s refusal.
    if (damage === "missing record") await rm(metadata);
    else if (damage === "invalid JSON") await writeFile(metadata, "{");
    else await writeJson(metadata, {
      protocol: damage === "malformed protocol" ? "unknown" : damage === "different protocol" ? 99 : PROTOCOL,
      profileKey: damage === "malformed profile" ? {} : { ...p.built.profileKey, pageCount: p.built.profileKey.pageCount + Number(damage === "different profile") },
    });
    await writeJson(join(folder, "response.json"), {
      ...request, state: "refused", protocol: PROTOCOL, profileKey: p.built.profileKey,
      reason,
    });
  };
  const result = await pushDeck(p.options);
  expect(result.code).toBe(1);
  expect(result.message.startsWith(`${reason}\n`)).toBe(true);
  const recovery = result.message.slice(reason.length + 1);
  expect(recovery).toContain(diagnostic);
  expect(recovery).toContain("Restore the complete build.");
  expect(recovery).not.toMatch(/reinstall|uninstall|^\s*open /im);
});

it("relays an unsupported slot diagnostic without an install decision", async () => {
  const p = await project();
  const reason = "The installed slot has no valid physical page index; the deck needs a reinstall.";
  outcomeGate.publish = (folder, request) => writeJson(join(folder, "response.json"), {
    ...request, state: "refused", protocol: PROTOCOL, profileKey: p.built.profileKey, reason,
  });
  expect(await pushDeck(p.options)).toEqual({ code: 1, message: reason });
});

it.each(["fresh refusal", "running", "stale", "other build", "current protocol", "not advertised"] as const)("keeps unsupported-peer diagnosis bounded for %s metadata", async kind => {
  const p = await project();
  await writeJson(join(p.built.folder, "status.json"), { id: p.built.id, state: "running", protocol: kind === "not advertised" ? PROTOCOL : 1, profileKey: p.built.profileKey, at: new Date(0).toISOString() });
  outcomeGate.publish = (folder, request) => writeJson(join(folder, "status.json"), {
    id: kind === "other build" ? "f".repeat(64) : request.id,
    state: kind === "running" ? "running" : "refused",
    protocol: kind === "current protocol" ? PROTOCOL : 1,
    profileKey: p.built.profileKey,
    at: kind === "stale" ? new Date(Date.parse(request.at) - 1).toISOString() : request.at,
    reason: "SENTINEL_UNSUPPORTED_PEER",
  });
  const result = await pushDeck(p.options);
  if (kind === "fresh refusal") {
    expect(result.code).toBe(1);
    expect(result).toEqual({ code: 1, message: "SENTINEL_UNSUPPORTED_PEER", note: "The installed shell replied using an older protocol." });
  } else {
    expect(result.code).toBe(2);
    expect(result.message).toContain("No shell answered");
    expect(result.message).not.toMatch(/^\s*open /m);
  }
});


it.each([13, 14])("reports a fresh refusal from a previously advertised protocol-%i status without an exact response", async protocol => {
  const p = await project();
  const statusFile = join(p.built.folder, "status.json");
  await writeJson(statusFile, {
    id: p.built.id, state: "running", protocol, profileKey: p.built.profileKey, at: new Date(0).toISOString(),
  });
  const home = join(p.root, "home");
  await mkdir(home);
  const cliEntry = fileURLToPath(new URL("../../dist/cli.js", import.meta.url));
  const child = spawn(process.execPath, [cliEntry, "push", p.options.deckModule, "--out", p.options.outDir, "--timeout", "2"], {
    cwd: p.root, env: { HOME: home, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" },
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => { stdout += chunk; });
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => { stderr += chunk; });
  const closed = new Promise<number | null>((resolve, reject) => {
    child.once("close", resolve);
    child.once("error", reject);
  });
  try {
    const requestFile = join(p.built.folder, "request.json");
    await expect.poll(() => readJson<PushRequest>(requestFile), { timeout: 5_000 }).toBeDefined();
    const request = await readJson<PushRequest>(requestFile);
    if (request === undefined) throw new Error("Push must publish its request before the shell refuses.");
    const commandInDiagnostic = '  open "/quoted/untrusted.streamDeckPlugin"';
    // Mount status supplies a diagnostic but cannot authorize any recovery action.
    await writeJson(statusFile, {
      id: request.id, state: "refused", protocol, profileKey: p.built.profileKey, at: request.at,
      reason: "The deck could not mount.\n" + commandInDiagnostic,
      installAdvice: "required",
    });
    expect(await closed).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toContain("  | The deck could not mount.\n  | " + commandInDiagnostic);
    expect(stderr).toContain("Check the LiquiDeck plugin log, fix the cause, then push again.");
    expect(stderr).not.toMatch(/^(?:Install recovery|If the error names|[ \t]*open[ \t])/m);
    expect(stderr).not.toContain("an older protocol");
  } finally {
    if (child.exitCode === null) child.kill();
    await closed;
  }
}, 30_000);

it("keeps waiting for an exact install decision after seeing a fresh refused status", async () => {
  const p = await project();
  const protocol = 14;
  const statusFile = join(p.built.folder, "status.json");
  await writeJson(statusFile, {
    id: p.built.id, state: "running", protocol, profileKey: p.built.profileKey, at: new Date(0).toISOString(),
  });
  const exactDiagnostic = "The installed profile needs to be replaced.";
  outcomeGate.publish = async (folder, request) => {
    const status = { id: request.id, state: "refused", protocol, profileKey: p.built.profileKey, at: request.at };
    await writeJson(statusFile, { ...status, reason: "Only mount status is available." });
    let polls = 0;
    outcomeGate.read = async () => {
      polls += 1;
      // The first poll can see only the mount status. The next has an exact decision.
      if (polls === 2) {
        await writeJson(join(folder, "response.json"), {
          ...status, requestId: request.requestId, reason: exactDiagnostic, installAdvice: "required",
        });
      }
    };
  };
  const result = await pushDeck({ ...p.options, timeoutMs: 2_000 });
  expect(result).toMatchObject({ code: 1, message: exactDiagnostic });
  expect(result.code === 1 ? result.installSteps : undefined).toContain("uninstall LiquiDeck");
});

/** Fixed wording from shells that put the profile recovery instruction in their diagnostic. */
const oldInstall = "In Stream Deck Preferences → Plugins, uninstall LiquiDeck (removes its profiles), then install fresh.";
const oldSlot = "The installed slot has no valid physical page index or matching profile layout; the deck needs a reinstall.";

it("preserves a legacy diagnostic and redraw without interpreting its same-line instructions", async () => {
  const p = await project();
  const redraw = 'The previous deck\'s redraw could not be confirmed: error reading "/logs/com.liquideck.plugin.streamDeckPlugin"';
  outcomeGate.publish = (folder, request) => writeJson(join(folder, "response.json"), {
    ...request, state: "refused", protocol: PROTOCOL, profileKey: p.built.profileKey,
    reason: oldSlot + " " + oldInstall + "\n  open \"/retired/com.liquideck.plugin.streamDeckPlugin\"\n" + redraw,
  });
  const result = await pushDeck(p.options);
  expect(result.code).toBe(1);
  expect(result.message).toContain(oldSlot + " " + oldInstall);
  expect(result.message).toContain(redraw);
  expect(result).not.toHaveProperty("installSteps");
});

it.each([undefined, "none"] as const)("keeps a deck error that quotes the install instructions with decision %s", async installAdvice => {
  const p = await project();
  const reason = "The deck could not parse this quoted help:\n" + oldInstall + "\n  open \"/notes/com.liquideck.plugin.streamDeckPlugin\"\nEnd of quoted help.";
  outcomeGate.publish = (folder, request) => writeJson(join(folder, "response.json"), {
    ...request, state: "refused", protocol: PROTOCOL, profileKey: p.built.profileKey, reason, installAdvice,
  });
  expect(await pushDeck(p.options)).toEqual({ code: 1, message: reason });
});

it("opens only the archive written by this push even if the shell names a different archive", async () => {
  const p = await project("Deck $HOME's results");
  const archive = join(p.options.outDir, "com.liquideck.plugin.streamDeckPlugin");
  const shellArchive = '/retired/com.liquideck.plugin.streamDeckPlugin"\n/subfolder/com.liquideck.plugin.streamDeckPlugin';
  outcomeGate.publish = (folder, request) => writeJson(join(folder, "response.json"), {
    ...request, state: "refused", protocol: PROTOCOL, profileKey: p.built.profileKey, installAdvice: "required",
    reason: oldSlot + "\n" + oldInstall + '\n  open "' + shellArchive + '"',
  });
  const result = await pushDeck(p.options);
  expect(result.code).toBe(1);
  expect(result.message).toContain("/retired/");
  expect(result.code === 1 ? result.installSteps : undefined).not.toContain("/retired/");
  const commands = (result.code === 1 ? result.installSteps ?? "" : "").split("\n").filter(line => line.trimStart().startsWith("open "));
  expect(commands).toHaveLength(1);
  const received = execFileSync("/bin/sh", ["-c", "open() { printf '%s\\000' \"$@\"; }\n" + commands.join("\n")], {
    env: { HOME: p.root, PATH: "" }, encoding: "utf8",
  });
  expect(received).toBe(archive + "\0");
  expect((await readFile(archive)).subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
});


it("does not report success for a damaged hash directory even when its old worker is still running", async () => {
  const p = await project();
  const candidate = join(p.built.folder, p.built.id);
  const worker = join(candidate, "worker.js");
  await rm(worker);
  outcomeGate.publish = (folder, request) => writeJson(join(folder, "response.json"), {
    ...request, state: "running", protocol: PROTOCOL, profileKey: p.built.profileKey,
  });
  const result = await pushDeck(p.options);
  expect(result.code).toBe(1);
  expect(result.message).toContain('Delete "' + candidate + '" and push again.');
  expect(await readCurrent(p.built.folder)).toBeUndefined();
  await expect(readFile(worker)).rejects.toMatchObject({ code: "ENOENT" });
});

it("keeps an exact refusal from an incompatible shell without requiring earlier mount status", async () => {
  const p = await project();
  const reason = "The shell rejected the worker protocol.";
  outcomeGate.publish = (folder, request) => writeJson(join(folder, "response.json"), {
    ...request, state: "refused", protocol: PROTOCOL - 1, profileKey: p.built.profileKey, reason,
  });
  const result = await pushDeck(p.options);
  expect(result.code).toBe(1);
  expect(result.message).toContain(reason);
  expect(result.message).not.toContain("No shell answered");
});


it.each([undefined, "none"] as const)("prints a quoted legacy install command as diagnostic text with decision %s", async installAdvice => {
  const p = await project();
  const home = join(p.root, "home");
  await mkdir(home);
  const cliEntry = fileURLToPath(new URL("../../dist/cli.js", import.meta.url));
  const child = spawn(process.execPath, [cliEntry, "push", p.options.deckModule, "--out", p.options.outDir], {
    cwd: p.root, env: { HOME: home, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" },
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => { stdout += chunk; });
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => { stderr += chunk; });
  const closed = new Promise<number | null>((resolve, reject) => {
    child.once("close", resolve);
    child.once("error", reject);
  });
  try {
    const requestFile = join(p.built.folder, "request.json");
    await expect.poll(() => readJson(requestFile), { timeout: 5_000 }).toBeDefined();
    const request = await readJson<PushRequest>(requestFile);
    const oldCommand = '  open "/quoted/com.liquideck.plugin.streamDeckPlugin"';
    await writeJson(join(p.built.folder, "response.json"), {
      ...request, state: "refused", protocol: PROTOCOL, profileKey: p.built.profileKey, installAdvice,
      reason: oldSlot + " " + oldInstall + "\n" + oldCommand,
    });
    expect(await closed).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toContain("| " + oldCommand);
    expect(stderr).not.toMatch(/^(?:Install recovery|[ \t]*open[ \t])/m);
    expect(stderr).toContain("Check the LiquiDeck plugin log, fix the cause, then push again.");
  } finally {
    if (child.exitCode === null) child.kill();
    await closed;
  }
}, 30_000);


it("prints generic recovery for the exact protocol-12 slot refusal", async () => {
  const p = await project();
  const home = join(p.root, "home");
  await mkdir(home);
  const cliEntry = fileURLToPath(new URL("../../dist/cli.js", import.meta.url));
  const child = spawn(process.execPath, [cliEntry, "push", p.options.deckModule, "--out", p.options.outDir], {
    cwd: p.root, env: { HOME: home, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" },
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => { stdout += chunk; });
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => { stderr += chunk; });
  const closed = new Promise<number | null>((resolve, reject) => {
    child.once("close", resolve);
    child.once("error", reject);
  });
  try {
    // The protocol-12 reply carries the two sentences as one diagnostic.
    const reason = oldSlot + " " + oldInstall;
    const requestFile = join(p.built.folder, "request.json");
    await expect.poll(() => readJson(requestFile), { timeout: 5_000 }).toBeDefined();
    const request = await readJson<PushRequest>(requestFile);
    await writeJson(join(p.built.folder, "response.json"), {
      ...request, state: "refused", protocol: 12, profileKey: p.built.profileKey, reason,
    });
    expect(await closed).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toBe("  | " + reason + "\nThe installed shell replied using an older protocol.\nCheck the LiquiDeck plugin log, fix the cause, then push again.\n");
    await expect(readFile(join(p.options.outDir, "com.liquideck.plugin.streamDeckPlugin"))).rejects.toMatchObject({ code: "ENOENT" });
  } finally {
    if (child.exitCode === null) child.kill();
    await closed;
  }
}, 30_000);

it("ignores install and repair decisions carried by a protocol-12 refusal", async () => {
  const p = await project();
  const reason = oldSlot + " " + oldInstall;
  outcomeGate.publish = (folder, request) => writeJson(join(folder, "response.json"), {
    ...request, state: "refused", protocol: 12, profileKey: { ...p.built.profileKey, pageCount: p.built.profileKey.pageCount + 1 },
    reason, installAdvice: "required", buildUnusable: true,
  });
  expect(await pushDeck(p.options)).toEqual({ code: 1, message: reason, note: "The installed shell replied using an older protocol." });
});

it("requires an install decision on a structured reply even when the profile differs", async () => {
  const p = await project();
  const reason = oldSlot + " " + oldInstall;
  outcomeGate.publish = (folder, request) => writeJson(join(folder, "response.json"), {
    ...request, state: "refused", protocol: 13, profileKey: { ...p.built.profileKey, pageCount: p.built.profileKey.pageCount + 1 }, reason,
  });
  expect(await pushDeck(p.options)).toEqual({ code: 1, message: reason });
});

it("checks stored bytes when an older shell answers running after the request is published", async () => {
  const p = await project();
  const directory = join(p.built.folder, p.built.id);
  outcomeGate.publish = async (folder, request) => {
    await rm(join(directory, "worker.js"));
    await writeJson(join(folder, "response.json"), {
      ...request, state: "running", protocol: PROTOCOL, profileKey: p.built.profileKey,
    });
  };
  const result = await pushDeck(p.options);
  expect(result.code).toBe(1);
  expect(result.message).toContain('Delete "' + directory + '" and push again.');
});
