/** Push responses belong to one exact request; mounted status cannot answer a different producer attempt. */
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it, vi } from "vitest";
import { emulateStreamDeckApp, profileLayout } from "@liquideck/stream-deck-app";

import { buildDeck } from "../../src/live/build-deck.js";
import { PROTOCOL, readCurrent, readJson, readStatus, writeCurrent, writeJson, type PushRequest } from "../../src/live/live-folder.js";
import { pushDeck } from "../../src/live/push.js";
import { startShell } from "../../src/live/shell.js";
import { useTemporaryHome } from "../temporary-home.js";

// Workers, plugin processes and children started here never see the home folder of whoever runs the tests.
useTemporaryHome();

/** Publish synthetic shell records after request publication, before the producer starts polling. */
const outcomeGate = vi.hoisted<{ publish: (folder: string, request: PushRequest) => Promise<void>; selected?: (folder: string) => Promise<void>; read?: () => void | Promise<void>; blockReply?: boolean }>(() => ({ publish: () => Promise.resolve() }));
vi.mock("node:fs/promises", async importOriginal => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    async readFile(...args: Parameters<typeof actual.readFile>) {
      if (typeof args[0] === "string" && args[0].endsWith("/response.json")) await outcomeGate.read?.();
      return actual.readFile(...args);
    },
    async rename(...args: Parameters<typeof actual.rename>) {
      const path = String(args[1]);
      if (outcomeGate.blockReply === true && path.endsWith("/response.json")) throw new Error("Reply publication failed.");
      await actual.rename(...args);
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
  delete outcomeGate.blockReply;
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

it("selects a build for an installed protocol 13 shell and accepts its exact running reply", async () => {
  const p = await project();
  const { folder, id, profileKey } = p.built;
  await writeJson(join(folder, "status.json"), { id, state: "running", protocol: 13, profileKey, at: new Date(0).toISOString() });
  outcomeGate.selected = async selectedFolder => {
    const request = await readJson<PushRequest>(join(selectedFolder, "request.json"));
    if (!request?.select) throw new Error("The shell needs a selecting request.");
    await writeJson(join(selectedFolder, "response.json"), { ...request, state: "running", protocol: 13, profileKey });
  };
  expect(await pushDeck(p.options)).toEqual({ code: 0, message: `Running deck ${id}.` });
  expect(await readCurrent(folder)).toBe(id);
});

it("propagates an I/O error when reading the reply", async () => {
  const p = await project();
  outcomeGate.publish = folder => mkdir(join(folder, "response.json"));
  await expect(pushDeck(p.options)).rejects.toMatchObject({ code: "EISDIR" });
});

it("accepts an exact reply despite malformed status at startup and during polling", async () => {
  const p = await project();
  await writeFile(join(p.built.folder, "status.json"), "{");
  outcomeGate.publish = (folder, request) => writeJson(join(folder, "response.json"), {
    ...request, protocol: PROTOCOL, state: "running",
  });
  expect(await pushDeck(p.options)).toEqual({ code: 0, message: `Running deck ${p.built.id}.` });
});

it("publishes a selecting request when the status has no profile key", async () => {
  const p = await project();
  await writeJson(join(p.built.folder, "status.json"), {
    id: p.built.id, at: new Date(0).toISOString(), protocol: PROTOCOL, state: "running",
  });
  outcomeGate.publish = async (folder, request) => {
    expect(request.select).toBe(true);
    await writeJson(join(folder, "response.json"), {
      ...request, protocol: PROTOCOL, state: "running", profileKey: p.built.profileKey,
    });
  };
  expect(await pushDeck(p.options)).toEqual({ code: 0, message: `Running deck ${p.built.id}.` });
});

it.each([12, 13, 14])("uses only authorized advice from an exact protocol %i refusal", async protocol => {
  const p = await project();
  const diagnostic = protocol === 12 ? "This build uses another protocol; the deck needs a reinstall." : "Shell reason.";
  outcomeGate.publish = (folder, request) => writeJson(join(folder, "response.json"), {
    ...request, protocol, state: "refused", reason: `${diagnostic}\n\x1b[2Jopen forged`, installAdvice: "required", archive: "/unused",
  });
  const result = await pushDeck(p.options);
  expect(result.code).toBe(1);
  expect(result.message.split("\n")).toEqual([
    `  | ${diagnostic}`, "  | \\u{1b}[2Jopen forged",
    protocol === 12 ? "Check the LiquiDeck plugin log, fix the cause, then push again." : expect.stringMatching(/uninstall LiquiDeck.*Pack this deck.*install fresh/),
  ]);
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
async function project() {
  const temporary = fileURLToPath(new URL("../../../../temp/", import.meta.url));
  await mkdir(temporary, { recursive: true });
  const root = await mkdtemp(join(temporary, "request-outcome-"));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "package.json"), JSON.stringify({ name: "Counter", type: "module" }));
  const deckModule = fileURLToPath(new URL("../../../../fixtures/counter-only/src/deck.ts", import.meta.url));
  const options = { deckModule, outDir: root, profileName: "Counter", timeoutMs: 100 };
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
      const record = {
        id: kind === "different build" ? "f".repeat(64) : request.id,
        requestId: kind === "different request" ? "another-request" : request.requestId,
        at: request.at,
        state: kind === "unsupported outcome" ? "unknown" : "refused", reason: "SENTINEL_REQUEST_REFUSAL", protocol: kind === "unsupported outcome" ? 1 : PROTOCOL, profileKey: p.built.profileKey,
      };
      await writeJson(join(folder, "response.json"), record);
      await writeJson(join(folder, "status.json"), record);
    }
  };
  const result = await pushDeck(p.options);
  expect(result.code).toBe(2);
  expect(result.message).toContain("No shell answered");
  expect(result.message).not.toContain('open "');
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
    await writeJson(join(folder, "response.json"), { id: request.id, requestId: request.requestId, at: request.at, state: sequence === 1 ? "refused" : "running", reason: "SENTINEL_REQUEST_REFUSAL", protocol: PROTOCOL, profileKey: p.built.profileKey });
  };
  const refused = await pushDeck(p.options);
  expect(refused.code).toBe(1);
  expect(refused.message).toContain("SENTINEL_REQUEST_REFUSAL");
  expect(refused.message).toContain("Check the LiquiDeck plugin log");
  expect((await pushDeck(p.options)).code).toBe(2);
  expect((await pushDeck(p.options)).code).toBe(0);
  expect(requests).toHaveLength(3);
  expect(new Set(requests.map(request => request.id))).toEqual(new Set([p.built.id]));
  expect(new Set(requests.map(request => request.requestId)).size).toBe(3);
  expect(await readJson(join(p.built.folder, "response.json"))).toMatchObject({ id: p.built.id, requestId: requests[2]?.requestId, at: requests[2]?.at, state: "running" });
  expect((await readdir(p.built.folder)).filter(path => path.startsWith("response"))).toEqual(["response.json"]);
});


it("times out when the only new status is a same-build crash", async () => {
  const p = await project();
  await writeJson(join(p.built.folder, "status.json"), { id: p.built.id, state: "running", protocol: 13, profileKey: p.built.profileKey, at: new Date(0).toISOString() });
  outcomeGate.publish = (folder, request) => writeJson(join(folder, "status.json"), {
    id: request.id, state: "refused", protocol: 13, profileKey: p.built.profileKey, at: request.at, reason: "Mounted worker crashed",
  });
  const result = await pushDeck(p.options);
  expect(result.code).toBe(2);
  expect(result.message).toContain("No shell answered");
});

it.each(["write", "read"] as const)("reports the refusal after recovery despite a reply %s failure", async failure => {
  const p = await project();
  const app = emulateStreamDeckApp({ profile: profileLayout(p.built.deck), collapseInstallWait: true });
  await writeCurrent(p.built.folder, p.built.id);
  const logs: string[] = [];
  const shell = await startShell(app, { folder: p.built.folder, profileKey: p.built.profileKey, env: {}, log: line => { logs.push(line); } });
  cleanup.push(() => shell.stop());
  const replyPath = join(p.built.folder, "response.json");
  if (failure === "read") await mkdir(replyPath);
  else outcomeGate.blockReply = true;
  outcomeGate.publish = async (folder, request) => {
    await expect.poll(() => readStatus(folder), { timeout: 10_000 }).toMatchObject({ requestId: request.requestId, state: "refused" });
    app.install();
    await expect.poll(() => readStatus(folder), { timeout: 10_000 }).toMatchObject({ id: request.id, state: "running" });
    if (failure === "read") {
      await expect.poll(() => logs.some(line => line.startsWith("The deck is running") && line.includes("EISDIR")), { timeout: 10_000 }).toBe(true);
      await rm(replyPath, { recursive: true });
      await writeJson(replyPath, {});
    }
  };
  const result = await pushDeck(p.options);
  expect(result.code).toBe(1);
  expect(result.message.split("\n")).toEqual([
    "  | No installed slots have appeared; the installed profile cannot be confirmed.",
    "Check the LiquiDeck plugin log, fix the cause, then push again.",
  ]);
}, 30_000);

it("uses exact fresh-install advice despite an unreadable fallback", async () => {
  const p = await project();
  outcomeGate.publish = async (folder, request) => {
    await mkdir(join(folder, "refusal.json"));
    await writeJson(join(folder, "response.json"), {
      ...request, protocol: PROTOCOL, state: "refused", reason: "The profile changed.", installAdvice: "required",
    });
  };
  const result = await pushDeck(p.options);
  expect(result.code).toBe(1);
  const [reason, advice] = result.message.split("\n");
  expect(reason).toBe("  | The profile changed.");
  expect(advice).toMatch(/uninstall LiquiDeck.*Pack this deck.*install fresh/);
});

it.each(["wrong request", "wrong build", "exact refusal"] as const)("uses a durable refusal only as generic advice for %s", async kind => {
  const p = await project();
  outcomeGate.publish = (folder, request) => writeJson(join(folder, "refusal.json"), {
    id: kind === "wrong build" ? "f".repeat(64) : request.id,
    requestId: kind === "wrong request" ? "another-request" : request.requestId,
    protocol: PROTOCOL, reason: "Refused build", installAdvice: "required",
  });
  const result = await pushDeck(p.options);
  expect(result.code).toBe(kind === "exact refusal" ? 1 : 2);
  if (kind === "exact refusal") expect(result.message).toBe("  | Refused build\nCheck the LiquiDeck plugin log, fix the cause, then push again.");
});

it.each(["absent", "running", "late refusal"] as const)("keeps a first tagged status refusal when the exact reply is %s", async reply => {
  const p = await project();
  outcomeGate.publish = async (folder, request) => {
    const record = { ...request, state: "refused", reason: "First refusal", protocol: 13, installAdvice: "required" };
    await writeJson(join(folder, "status.json"), record);
    let polls = 0;
    outcomeGate.read = async () => {
      if (++polls !== 2 || reply === "absent") return;
      await writeJson(join(folder, "status.json"), { ...record, state: "running" });
      await writeJson(join(folder, "response.json"), { ...record, state: reply === "running" ? "running" : "refused", reason: "Exact refusal" });
    };
  };
  const result = await pushDeck({ ...p.options, timeoutMs: 500 });
  expect(result.code).toBe(1);
  expect(result.message.split("\n")).toEqual(reply === "late refusal"
    ? ["  | Exact refusal", expect.stringMatching(/uninstall LiquiDeck.*Pack this deck/)]
    : ["  | First refusal", "Check the LiquiDeck plugin log, fix the cause, then push again."]);
});
