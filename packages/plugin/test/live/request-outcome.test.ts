/** Push responses belong to one exact request; mounted status cannot answer a different producer attempt. */
import { execFile, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { chmod, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";
import { afterEach, expect, it, vi } from "vitest";

import { buildDeck } from "../../src/live/build-deck.js";
import { PROTOCOL, readCurrent, readJson, writeJson, type PushRequest } from "../../src/live/live-folder.js";
import { pushDeck } from "../../src/live/push.js";
import { PLUGIN_ARCHIVE_NAME } from "../../src/manifest.js";
import { packDeck } from "../../src/pack/pack-deck.js";
import { useTemporaryHome } from "../temporary-home.js";

// Workers, plugin processes and children started here never see the home folder of whoever runs the tests.
const testHome = useTemporaryHome();

const cli = fileURLToPath(new URL("../../dist/cli.js", import.meta.url));

/** Keep both terminal streams and the actual exit status of the published command. */
function command(root: string, args: readonly string[], nodeArgs: readonly string[] = [], timeout = 20_000): Promise<{ code: number | string | null; stdout: string; stderr: string }> {
  return new Promise(resolve => {
    execFile(process.execPath, [...nodeArgs, cli, ...args], { cwd: root, env: { HOME: testHome.folder(), PATH: "/usr/bin:/bin:/usr/sbin:/sbin" }, timeout, killSignal: "SIGKILL" }, (error, stdout, stderr) => {
      resolve({ code: error === null ? 0 : error.code ?? null, stdout, stderr });
    });
  });
}

/** Observe request acknowledgement and archive publication at their filesystem boundaries. */
const outcomeGate = vi.hoisted<{
  publish: (folder: string, request: PushRequest) => Promise<void>;
  selected?: (folder: string) => Promise<void>;
  read?: () => void | Promise<void>;
  archive?: () => Promise<void>;
  beforeArchiveReplace?: (temporary: string, destination: string) => Promise<void>;
}>(() => ({ publish: () => Promise.resolve() }));
vi.mock("node:fs/promises", async importOriginal => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    async readdir(...args: Parameters<typeof actual.readdir>) {
      if (String(args[0]).endsWith(".sdPlugin")) await outcomeGate.archive?.();
      return actual.readdir(...args);
    },
    async readFile(...args: Parameters<typeof actual.readFile>) {
      if (typeof args[0] === "string" && args[0].endsWith("/response.json")) await outcomeGate.read?.();
      return actual.readFile(...args);
    },
    async rename(...args: Parameters<typeof actual.rename>) {
      const path = String(args[1]);
      if (path.endsWith(`/${PLUGIN_ARCHIVE_NAME}`)) await outcomeGate.beforeArchiveReplace?.(String(args[0]), path);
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
  delete outcomeGate.archive;
  delete outcomeGate.beforeArchiveReplace;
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
    expect(second.message).toContain(`busy with producer process ${String(process.pid)} (pack or push)`);
    expect(second.message).toContain(join(p.built.folder, ".push-claim"));
    expect(second.message).toMatch(/if no pack or push is running.*remove.*retry/i);
  } finally { release(); }
  expect((await first).code).toBe(0);
});

it("rejects a pack while push owns a published request and lets that push read its answer", async () => {
  const p = await project();
  const selected = Promise.withResolvers<undefined>();
  const resume = Promise.withResolvers<undefined>();
  outcomeGate.selected = async () => { selected.resolve(undefined); await resume.promise; };
  const pushing = pushDeck(p.options);
  const requestFile = join(p.built.folder, "request.json");
  try {
    await Promise.race([selected.promise, pushing.then(() => { throw new Error("Push finished before selecting its build."); })]);
    const request = await readJson<PushRequest>(requestFile);
    if (request === undefined) throw new Error("Push must publish its request before selecting its build.");
    const packed = await command(p.root, ["pack", p.options.deckModule, "--out", p.root, "--name", "Competing"]);
    expect(await readJson(requestFile)).toEqual(request);
    expect(await readCurrent(p.built.folder)).toBe(p.built.id);
    expect(packed, JSON.stringify(packed)).toMatchObject({ code: 3, stdout: "" });
    expect(packed.stderr).toMatch(/busy.*producer process/);
    await expect(stat(join(p.root, PLUGIN_ARCHIVE_NAME))).rejects.toMatchObject({ code: "ENOENT" });
    await writeJson(join(p.built.folder, "response.json"), { ...request, state: "running", protocol: PROTOCOL, profileKey: p.built.profileKey });
  } finally { resume.resolve(undefined); await pushing; }
  expect((await pushing).code).toBe(0);
}, 30_000);

it.each(["pack", "refused push"] as const)("keeps the %s archive exclusive through ZIP enumeration", async owner => {
  const p = await project();
  const reading = Promise.withResolvers<undefined>();
  const resume = Promise.withResolvers<undefined>();
  outcomeGate.archive = async () => { reading.resolve(undefined); await resume.promise; };
  const reason = "The installed shell refused the candidate build.";
  const installedProfile = { ...p.built.profileKey, pageCount: p.built.profileKey.pageCount + 1 };
  outcomeGate.publish = (folder, request) => writeJson(join(folder, "response.json"), {
    ...request, state: "refused", protocol: PROTOCOL, profileKey: installedProfile, reason, installAdvice: "required",
  });
  const first = owner === "pack" ? packDeck(p.options) : pushDeck(p.options);
  try {
    await Promise.race([reading.promise, first.then(() => { throw new Error("The producer finished before enumerating the archive."); })]);
    const packed = await command(p.root, ["pack", p.options.deckModule, "--out", p.root, "--name", "Competing"]);
    const pushed = owner === "pack" ? await command(p.root, ["push", p.options.deckModule, "--out", p.root, "--timeout", "0.1"]) : undefined;
    // Read the first producer's actual archive even if the rival got past the claim.
    resume.resolve(undefined);
    const result = await first;
    const archive = join(p.root, PLUGIN_ARCHIVE_NAME);
    const entries = unzipSync(await readFile(archive));
    const profiles = Object.keys(entries).filter(name => name.endsWith(".streamDeckProfile"));
    expect(profiles).toEqual([expect.stringMatching(/\/Counter\.streamDeckProfile$/)]);
    const config = entries["com.liquideck.plugin.sdPlugin/bin/live.json"];
    expect(JSON.parse(Buffer.from(config ?? []).toString())).toMatchObject({ profileKey: { name: "Counter" } });
    if ("code" in result) expect(result).toEqual({ code: 1, message: reason, installSteps: oldInstall + "\n  open '" + archive + "'" });
    else expect(result.pluginFile).toBe(archive);
    expect(packed, JSON.stringify(packed)).toMatchObject({ code: 3, stdout: "" });
    expect(packed.stderr).toMatch(/busy.*producer process/);
    if (pushed !== undefined) {
      expect(pushed, JSON.stringify(pushed)).toMatchObject({ code: 3, stdout: "" });
      expect(pushed.stderr).toMatch(/busy.*producer process/);
      expect(await readJson(join(p.built.folder, "request.json"))).toBeUndefined();
    }
  } finally { resume.resolve(undefined); await first; }
}, 30_000);

it("replaces an archive FIFO without waiting for a reader or leaving the producer claim", async () => {
  const p = await project();
  const archive = join(p.root, PLUGIN_ARCHIVE_NAME);
  execFileSync("/usr/bin/mkfifo", [archive], { timeout: 5_000, killSignal: "SIGKILL" });
  // Only the killable CLI child can open the FIFO. The test never supplies a reader.
  const result = await command(p.root, ["pack", p.options.deckModule, "--out", p.root, "--name", "Counter"], [], 5_000);
  expect(result, JSON.stringify(result)).toMatchObject({ code: 0, stderr: "" });
  expect(result.stdout).toContain(archive);
  expect((await stat(archive)).isFile()).toBe(true);
  expect(Object.keys(unzipSync(await readFile(archive)))).toContain("com.liquideck.plugin.sdPlugin/profiles/Counter.streamDeckProfile");
  await expect(stat(join(p.built.folder, ".push-claim"))).rejects.toMatchObject({ code: "ENOENT" });
}, 15_000);

it("keeps the complete previous archive visible until the new archive is ready", async () => {
  const p = await project();
  const { pluginFile } = await packDeck(p.options);
  const previous = await readFile(pluginFile);
  let replacement: Buffer | undefined;
  outcomeGate.beforeArchiveReplace = async (temporary, destination) => {
    expect(destination).toBe(pluginFile);
    expect(await readFile(destination)).toEqual(previous);
    replacement = await readFile(temporary);
    expect(Object.keys(unzipSync(replacement))).toContain("com.liquideck.plugin.sdPlugin/profiles/Replacement.streamDeckProfile");
  };
  await packDeck({ ...p.options, profileName: "Replacement" });
  expect(replacement).toBeDefined();
  expect(await readFile(pluginFile)).toEqual(replacement);
});

it.each([
  { mode: 0o600, umask: 0o022 },
  { mode: 0o660, umask: 0o077 },
])("preserves an existing regular archive's mode $mode under umask $umask", async ({ mode, umask }) => {
  const p = await project();
  const archive = join(p.root, PLUGIN_ARCHIVE_NAME);
  await writeFile(archive, "previous archive");
  await chmod(archive, mode);

  // Isolate the creation mask to the CLI so the test runner's mask cannot determine the result.
  const setMask = join(p.root, "archive-umask.mjs");
  await writeFile(setMask, `
    import { isMainThread } from "node:worker_threads";
    if (isMainThread) process.umask(${String(umask)});
  `);
  const result = await command(p.root, ["pack", p.options.deckModule, "--out", p.root], ["--import", setMask]);
  expect(result, JSON.stringify(result)).toMatchObject({ code: 0, stderr: "" });
  expect(Object.keys(unzipSync(await readFile(archive)))).toContain("com.liquideck.plugin.sdPlugin/profiles/Counter.streamDeckProfile");
  expect((await stat(archive)).mode & 0o777).toBe(mode);
}, 30_000);

it("lets a new pack reclaim the claim after a pack exits during archive creation", async () => {
  const p = await project();
  const interrupt = join(p.root, "interrupt-pack.mjs");
  // Exit inside the CLI's ZIP enumeration without running its normal claim cleanup.
  await writeFile(interrupt, `
    import files from "node:fs/promises";
    import { syncBuiltinESMExports } from "node:module";
    const readdir = files.readdir;
    files.readdir = (path, ...options) => {
      if (String(path).endsWith(".sdPlugin")) process.exit(71);
      return readdir(path, ...options);
    };
    syncBuiltinESMExports();
  `);
  const args = ["pack", p.options.deckModule, "--out", p.root];
  const killed = await command(p.root, args, ["--import", interrupt]);
  expect(killed, JSON.stringify(killed)).toMatchObject({ code: 71, stdout: "" });
  const claim = join(p.built.folder, ".push-claim");
  expect(await readdir(claim)).toEqual([expect.stringMatching(/^owner-\d+-/)]);
  const retry = await command(p.root, args);
  expect(retry, JSON.stringify(retry)).toMatchObject({ code: 0, stderr: "" });
  expect(retry.stdout).toContain(join(p.root, PLUGIN_ARCHIVE_NAME));
  await expect(stat(claim)).rejects.toMatchObject({ code: "ENOENT" });
}, 30_000);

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

it.each(["pack", "push"] as const)("exits 3 when %s cannot reclaim a dead producer's readable claim", async producer => {
  const p = await project();
  const child = spawn("/usr/bin/true", [], { stdio: "ignore" });
  await once(child, "exit");
  if (child.pid === undefined) throw new Error("The claim fixture process did not start.");
  expect(child.exitCode).toBe(0);
  const deadPid = child.pid;
  expect(() => process.kill(deadPid, 0)).toThrow(expect.objectContaining({ code: "ESRCH" }));

  const claim = join(p.built.folder, ".push-claim");
  const marker = `owner-${String(deadPid)}-sentinel`;
  await mkdir(claim);
  await writeFile(join(claim, marker), "");
  // Some filesystems deny renaming onto a non-writable directory before inspection.
  // Deny only the stale marker rename so both CLIs reach the takeover branch.
  const denyTakeover = join(p.root, "deny-takeover.mjs");
  await writeFile(denyTakeover, `
    import fs from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    const rename = fs.renameSync;
    fs.renameSync = (source, destination) => {
      if (source === ${JSON.stringify(join(claim, marker))}) {
        throw Object.assign(new Error("fixture denied stale marker rename"), { code: "EACCES" });
      }
      return rename(source, destination);
    };
    syncBuiltinESMExports();
  `);
  const result = await command(p.root, [producer, p.options.deckModule, "--out", p.root], ["--import", denyTakeover]);
  expect(await readdir(claim)).toEqual([marker]);
  expect(await readdir(p.built.folder)).not.toContainEqual(expect.stringMatching(/^\.push-claim\./));
  expect(result, JSON.stringify(result)).toMatchObject({ code: 3, stdout: "" });
  expect(result.stderr).toContain(`The owner of "${claim}" cannot be checked.`);
  expect(result.stderr).toMatch(/if no pack or push is running, remove it and retry/i);
}, 30_000);

it("treats a producer that cannot be signalled as alive", async () => {
  const p = await project();
  const claim = join(p.built.folder, ".push-claim");
  await mkdir(claim);
  await writeFile(join(claim, `owner-${String(process.pid)}-sentinel`), "");
  vi.spyOn(process, "kill").mockImplementation(() => { throw Object.assign(new Error("denied"), { code: "EPERM" }); });
  const result = await pushDeck(p.options);
  expect(result.code).toBe(3);
  expect(result.message).toContain(String(process.pid));
  expect(result.message).toMatch(/if no pack or push is running.*remove.*retry/i);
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

it.each([
  ["pack", "missing target"],
  ["push", "empty directory"],
] as const)("ends %s with a claim diagnostic for a symlink (%s)", async (producer, kind) => {
  const p = await project();
  const claim = join(p.built.folder, ".push-claim");
  const target = join(p.root, "claim-target");
  if (kind === "empty directory") await mkdir(target);
  await symlink(target, claim);

  const result = await command(p.root, [producer, p.options.deckModule, "--out", p.root]);
  expect(result, JSON.stringify(result)).toMatchObject({ code: 3, stdout: "" });
  expect(result.stderr).toContain(claim);
  expect(result.stderr).toMatch(/if no pack or push is running.*remove.*retry/i);
}, 30_000);

it("requires an owner marker to be a file even when its name looks valid", async () => {
  const p = await project();
  const claim = join(p.built.folder, ".push-claim");
  await mkdir(join(claim, `owner-${String(process.pid)}-sentinel`), { recursive: true });

  const result = await pushDeck(p.options);
  expect(result.code).toBe(3);
  expect(result.message).toMatch(/unrecognized claim/);
  expect(result.message).toContain(claim);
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
async function project(outputPath = "") {
  const temporary = fileURLToPath(new URL("../../../../temp/", import.meta.url));
  await mkdir(temporary, { recursive: true });
  const projectFolder = await mkdtemp(join(temporary, "request-outcome-"));
  cleanup.push(() => rm(projectFolder, { recursive: true, force: true }));
  const root = join(projectFolder, outputPath);
  await mkdir(root, { recursive: true });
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

it.each([
  [PROTOCOL, ""],
  [PROTOCOL - 1, ""],
  // A path segment may itself end with the archive name and a quote before the newline.
  [PROTOCOL, 'com.liquideck.plugin.streamDeckPlugin"\nwith newline/and "quotes"'],
] as const)("reports a refusal and archive failure at the command line with shell protocol %i and output subpath %j", async (protocol, outputPath) => {
  const p = await project(outputPath);
  const archive = join(p.root, "com.liquideck.plugin.streamDeckPlugin");
  // A directory at the destination blocks archive publication even after staging succeeds.
  await mkdir(archive);
  const profileKey = { ...p.built.profileKey, pageCount: p.built.profileKey.pageCount + 1 };
  const status = join(p.built.folder, "status.json");
  await writeJson(status, { id: p.built.id, state: "running", protocol, profileKey, at: new Date(0).toISOString() });
  const pushed = command(p.root, ["push", p.options.deckModule, "--out", p.root]);
  const requestFile = join(p.built.folder, "request.json");
  await expect.poll(() => readJson(requestFile), { timeout: 10_000 }).toBeDefined();
  const request = await readJson<PushRequest>(requestFile);
  const reason = protocol === PROTOCOL ? oldSlot : "  The installed shell refused the candidate profile.\t ";
  const detail = "The previous deck's redraw could not be confirmed: output error";
  const answer = protocol === PROTOCOL ? join(p.built.folder, "response.json") : status;
  // Some installed shells include their own open command before push has written anything.
  const shellMessage = protocol === PROTOCOL ? `${reason}\n${legacyInstallCommand(archive)}\n${detail}` : reason;
  await writeJson(answer, { ...request, state: "refused", protocol, profileKey, reason: shellMessage });

  const result = await pushed;
  expect(result, JSON.stringify(result)).toMatchObject({ code: 1, stdout: "" });
  expect(result.stderr).toContain(`${reason}\n`);
  if (protocol !== PROTOCOL) {
    expect(result.stderr).toBe("  | " + reason + "\nThe installed shell replied using an older protocol.\nCheck the LiquiDeck plugin log, fix the cause, then push again.\n");
    return;
  }
  expect(result.stderr).toMatch(/could not write.*installable archive/i);
  expect(result.stderr).toContain("EISDIR: illegal operation on a directory");
  expect(result.stderr).toContain(`'${archive.replaceAll("\n", "\n  | ")}'`);
  expect(result.stderr).not.toMatch(/^(?:Install recovery|[ \t]*open[ \t])/m);
  expect(result.stderr).toContain("\n  | " + detail + "\n");
}, 30_000);

it("fails pack visibly when the archive cannot be written", async () => {
  const p = await project();
  const archive = join(p.root, PLUGIN_ARCHIVE_NAME);
  await mkdir(archive);
  const result = await command(p.root, ["pack", p.options.deckModule, "--out", p.root]);
  expect(result, JSON.stringify(result)).toMatchObject({ code: 1, stdout: "" });
  expect(result.stderr).toMatch(/EISDIR.*com\.liquideck\.plugin\.streamDeckPlugin/);
  expect((await stat(archive)).isDirectory()).toBe(true);
  expect((await readdir(p.root)).filter(path => path.startsWith(PLUGIN_ARCHIVE_NAME))).toEqual([PLUGIN_ARCHIVE_NAME]);
  await expect(stat(join(p.built.folder, ".push-claim"))).rejects.toMatchObject({ code: "ENOENT" });
}, 30_000);

it("exits with failure when a preloaded SDK intercepts an unexpected CLI error", async () => {
  // The installed SDK registers an uncaught-exception listener on import.
  const home = testHome.folder();
  const result = await command(home, ["push", "missing-deck.ts"], ["--import", import.meta.resolve("@elgato/streamdeck")]);
  expect(result, JSON.stringify(result)).toMatchObject({ code: 1, stdout: "" });
});

it("keeps the refusal and archive error when build ownership also fails to release", async () => {
  const p = await project();
  const reason = "The installed shell refused the candidate build.";
  const owners = join(p.built.folder, ".build-owners", p.built.id);
  const savedOwners = `${owners}.saved`;
  await mkdir(join(p.root, "com.liquideck.plugin.streamDeckPlugin"));
  outcomeGate.publish = async (folder, request) => {
    // An obstruction introduced after publication prevents the producer from releasing its pin.
    await rename(owners, savedOwners);
    cleanup.push(async () => { await rm(owners, { force: true }); await rename(savedOwners, owners); });
    await writeFile(owners, "obstructed ownership directory");
    await writeJson(join(folder, "response.json"), { ...request, state: "refused", protocol: PROTOCOL, profileKey: p.built.profileKey, reason });
  };
  const result = await pushDeck(p.options);
  expect(result.code).toBe(1);
  expect(result.message).toContain(`${reason}\n`);
  expect(result.message).toMatch(/could not write.*installable archive.*EISDIR/i);
  expect(result.message).toMatch(/could not release.*build.*(EEXIST|ENOTDIR)/i);
  expect(result.message).not.toMatch(/\bopen "/i);
});

it("prints the usage error and exits 2 for an unknown option", async () => {
  const result = await command(testHome.folder(), ["push", "deck.ts", "--unknown"]);
  expect(result, JSON.stringify(result)).toMatchObject({ code: 2, stdout: "" });
  expect(result.stderr).toContain("--unknown");
});

it.each(["pack", "push"] as const)("documents all %s exit statuses when the deck module is missing", async producer => {
  const result = await command(testHome.folder(), [producer]);
  expect(result, JSON.stringify(result)).toMatchObject({ code: 2, stdout: "" });
  const help = result.stderr.split("\n").find(line => line.startsWith(`  ${producer} exit codes:`));
  expect(help).toMatch(/\b0\b.*\b1\b.*\b2\b.*invalid usage.*\b3\b/);
  if (producer === "push") expect(help).toMatch(/\b1\b.*failed.*\b2\b.*no answer/);
});

it.each([PROTOCOL, PROTOCOL - 1])("reports an unreadable build record with a refusal from shell protocol %i", async shellProtocol => {
  const p = await project();
  const reason = "The installed shell refused the candidate build.";
  const archive = join(p.root, "com.liquideck.plugin.streamDeckPlugin");
  const metadata = join(p.built.folder, p.built.id, "build.json");
  const status = join(p.built.folder, "status.json");
  await writeJson(status, { id: p.built.id, state: "running", protocol: shellProtocol, profileKey: p.built.profileKey, at: new Date(0).toISOString() });
  outcomeGate.publish = async (folder, request) => {
    // A directory in place of the published record makes the read fail before parsing.
    await rename(metadata, `${metadata}.saved`);
    await mkdir(metadata);
    await writeJson(shellProtocol === PROTOCOL ? join(folder, "response.json") : status, {
      ...request, state: "refused", protocol: shellProtocol, profileKey: p.built.profileKey, reason,
    });
  };

  const result = await pushDeck(p.options);
  expect(result.code).toBe(1);
  if (shellProtocol !== PROTOCOL) {
    expect(result).toEqual({ code: 1, message: reason, note: "The installed shell replied using an older protocol." });
    await expect(stat(archive)).rejects.toMatchObject({ code: "ENOENT" });
    return;
  }
  expect(result.message.startsWith(`${reason}\n`)).toBe(true);
  expect((await stat(archive)).isFile()).toBe(true);
  expect(result.message).not.toMatch(/uninstall|^\s*open /im);
  expect(result.message).toContain(`Could not determine recovery advice: Cannot read "${metadata}": EISDIR: illegal operation on a directory, read`);
});

it("withholds the install command when the shell requests it but the build record is unreadable", async () => {
  const p = await project();
  const out = join(p.root, "current output");
  const shellArchive = join(p.root, PLUGIN_ARCHIVE_NAME);
  const archive = join(out, PLUGIN_ARCHIVE_NAME);
  // The shell and producer share live records but have separate archive destinations.
  await mkdir(out);
  await symlink(p.built.folder, join(out, "live"));
  const pushed = command(p.root, ["push", p.options.deckModule, "--out", out]);
  const requestFile = join(p.built.folder, "request.json");
  await expect.poll(() => readJson(requestFile), { timeout: 10_000 }).toBeDefined();
  const request = await readJson<PushRequest>(requestFile);
  if (request === undefined) throw new Error("Push must publish a request before the shell can refuse it.");
  const metadata = join(p.built.folder, request.id, "build.json");
  await rename(metadata, `${metadata}.saved`);
  await mkdir(metadata);
  const reason = oldSlot;
  const detail = "The previous deck's redraw could not be confirmed: output error";
  await writeJson(join(p.built.folder, "response.json"), {
    ...request, state: "refused", protocol: PROTOCOL, profileKey: p.built.profileKey,
    reason: `${reason}\n${legacyInstallCommand(shellArchive)}\n${detail}`,
  });

  const result = await pushed;
  expect(result, JSON.stringify(result)).toMatchObject({ code: 1, stdout: "" });
  expect((await stat(archive)).isFile()).toBe(true);
  await expect(stat(shellArchive)).rejects.toMatchObject({ code: "ENOENT" });
  expect(result.stderr).toContain("Could not determine recovery advice:");
  expect(result.stderr).toMatch(/build\.json.*EISDIR/);
  expect(result.stderr).not.toMatch(/^(?:Install recovery|[ \t]*open[ \t])/m);
  expect(result.stderr).toContain("\n  | " + detail + "\n");
}, 30_000);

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
  expect(recovery).not.toMatch(/reinstall|uninstall|open "/i);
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
    expect(result.message).not.toContain('open "');
  }
});


it.each([13, 14])("reports a fresh refusal from a previously advertised protocol-%i status without an exact response", async protocol => {
  const p = await project();
  const statusFile = join(p.built.folder, "status.json");
  await writeJson(statusFile, {
    id: p.built.id, state: "running", protocol, profileKey: p.built.profileKey, at: new Date(0).toISOString(),
  });
  const finished = command(p.root, ["push", p.options.deckModule, "--out", p.options.outDir, "--timeout", "2"]);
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
  const { code, stdout, stderr } = await finished;
  expect(code).toBe(1);
  expect(stdout).toBe("");
  expect(stderr).toContain("  | The deck could not mount.\n  | " + commandInDiagnostic);
  expect(stderr).toContain("Check the LiquiDeck plugin log, fix the cause, then push again.");
  expect(stderr).not.toMatch(/^(?:Install recovery|If the error names|[ \t]*open[ \t])/m);
  expect(stderr).not.toContain("an older protocol");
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

/** Earlier installed shells embedded their own output path in a diagnostic. */
function legacyInstallCommand(path: string): string {
  return oldInstall + '\n  open "' + path + '"';
}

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


it("preserves a read-only archive instead of replacing its bytes during refused push or pack", async () => {
  const p = await project();
  const archive = join(p.options.outDir, PLUGIN_ARCHIVE_NAME);
  await writeFile(archive, "author's archive");
  await chmod(archive, 0o444);
  outcomeGate.publish = (folder, request) => writeJson(join(folder, "response.json"), {
    ...request, state: "refused", protocol: PROTOCOL, profileKey: p.built.profileKey,
    reason: "Incompatible installed slots.", installAdvice: "required",
  });
  const result = await pushDeck(p.options);
  expect(result.code).toBe(1);
  expect(result.message).toContain("Incompatible installed slots.");
  expect(result.message).toMatch(/read.only/i);
  expect(result.message).not.toMatch(/uninstall|^\s*open /im);
  await expect(packDeck(p.options)).rejects.toThrow(/read.only/i);
  expect(await readFile(archive, "utf8")).toBe("author's archive");
  expect((await stat(archive)).mode & 0o777).toBe(0o444);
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
