/**
 * Retirement through native workers and the real folder watcher: a committed
 * successor stays usable while old action executions settle. Controlled worker
 * messages supply deferred outcomes; worker exit proves disposal. A fake shell
 * clock fixes the grace deadline without replacing worker execution or the SDK
 * seam's outcome barriers.
 */
import { spawn } from "node:child_process";
import { access, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Worker, WorkerOptions } from "node:worker_threads";
import type { AppListeners, SlotAppearance, StreamDeckApp } from "@liquideck/stream-deck-app";
import { afterEach, expect, it, vi } from "vitest";

import { buildDeck } from "../../src/live/build-deck.js";
import { PROTOCOL, readCurrent, readJson, readStatus, writeCurrent, writeJson, type PushResponse } from "../../src/live/live-folder.js";
import { DeckWorker, startShell } from "../../src/live/shell.js";
import { pushDeck } from "../../src/live/push.js";
import { useTemporaryHome } from "../temporary-home.js";

// Workers, plugin processes and children started here never see the home folder of whoever runs the tests.
useTemporaryHome();

/** Hold only a chosen publication/removal I/O boundary; real filesystem operations and watching still run. */
const pruningGate = vi.hoisted<{ beforeRemove: (path: unknown) => Promise<void> }>(() => ({ beforeRemove: () => Promise.resolve() }));
vi.mock("node:fs/promises", async importOriginal => {
  const native = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...native,
    async rm(...args: Parameters<typeof native.rm>) {
      await pruningGate.beforeRemove(args[0]);
      return native.rm(...args);
    },
  };
});

/** Captured port traffic is diagnostic data; lifecycle assertions also await the native exit event. */
interface Observation {
  readonly worker: Worker;
  readonly received: unknown[];
  readonly sent: { readonly value: unknown; readonly at: number }[];
  readonly exit: Promise<number>;
  exited: boolean;
  terminatedAt: number | undefined;
}

/** Observe, rather than replace, native workers. Describing workers retain their normal ownership in buildDeck. */
const observations = vi.hoisted<{ readonly workers: Observation[] }>(() => ({ workers: [] }));
vi.mock("node:worker_threads", async importOriginal => {
  const native = await importOriginal<typeof import("node:worker_threads")>();
  return {
    ...native,
    Worker: class extends native.Worker {
      /** Only deck runtime workers are observed; the constructor still starts the native thread. */
      private readonly observation: Observation | undefined;
      constructor(path: string | URL, options?: WorkerOptions) {
        super(path, options);
        if (!String(path).endsWith("worker.js")) return;
        const closed = Promise.withResolvers<number>();
        const observation: Observation = { worker: this, received: [], sent: [], exit: closed.promise, exited: false, terminatedAt: undefined };
        this.observation = observation;
        observations.workers.push(observation);
        this.on("message", (value: unknown) => { observation.received.push(value); });
        this.once("exit", code => { observation.exited = true; closed.resolve(code); });
      }
      /** FIFO delivery remains native; timestamps name the shell's controlled clock. */
      override postMessage(value: unknown): void {
        this.observation?.sent.push({ value, at: Date.now() });
        super.postMessage(value);
      }
      /** Native termination and its exit event prove resource reclamation, including leaked timers. */
      override terminate(): Promise<number> {
        if (this.observation !== undefined) this.observation.terminatedAt = Date.now();
        return super.terminate();
      }
    },
  };
});

/** Outcome polling keeps its native timer even while the shell's grace clock is frozen. */
const nativeTimer = setTimeout;
/** The real polling deadline must keep advancing when tests replace global performance. */
const nativeNow = performance.now.bind(performance);
/** Cancels a native timer even after a test has replaced the global `clearTimeout`. */
const nativeClearTimer = clearTimeout;
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  vi.useRealTimers();
  // `Date.now` follows real time again, so cleanup can join an in-process
  // push even when its shell never answered. This also removes `settle` spies.
  vi.restoreAllMocks();
  pruningGate.beforeRemove = () => Promise.resolve();
  // A failed test may still have a deliberately blocked native thread and a
  // discarded fake stop timer. Exit first releases every owned shell barrier;
  // the assertions above have already required normal lifecycle disposal.
  for (const observed of observations.workers) await observed.worker.terminate();
  for (const dispose of cleanup.splice(0).reverse()) await dispose();
  observations.workers.splice(0);
});

/** Exercise the consumed push command in a native process with only a disposable home. */
function pushCommand(project: { readonly root: string; readonly module: string; readonly outDir: string }) {
  const cli = fileURLToPath(new URL("../../dist/cli.js", import.meta.url));
  return new Promise<{ readonly code: number | null; readonly stdout: string; readonly stderr: string }>((resolve, reject) => {
    const child = spawn(process.execPath, [cli, "push", project.module, "--out", project.outDir], {
      cwd: project.root, env: { HOME: join(project.root, "home"), PATH: "/usr/bin:/bin:/usr/sbin:/sbin" }, timeout: 20_000,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (value: Buffer) => { stdout += value.toString(); });
    child.stderr.on("data", (value: Buffer) => { stderr += value.toString(); });
    child.once("error", reject);
    child.once("close", code => { resolve({ code, stdout, stderr }); });
  });
}

/** Failure receipts retain pointer/build/status/CLI evidence without trusting a reviewer's captured output. */
async function pruningReceipt(name: string, p: Awaited<ReturnType<typeof installed>>, result: unknown): Promise<void> {
  const current = await readCurrent(p.original.folder);
  const status = await readStatus(p.original.folder);
  const directories = await readdir(p.original.folder);
  await writeFile(new URL(`../../../../scratch/${name}.json`, import.meta.url), JSON.stringify({ current, status, directories, result, images: p.images.map(text), logs: p.logs }, null, 2));
}

/** Poll only for observable I/O completion, with a real upper bound independent of the fake grace clock. */
async function until(assertion: () => void | Promise<void>, timeoutMs = 2_000): Promise<void> {
  const deadline = nativeNow() + timeoutMs;
  for (;;) {
    try { await assertion(); return; }
    catch (error) {
      if (nativeNow() >= deadline) throw error;
      await new Promise<void>(resolve => { nativeTimer(resolve, 1); });
    }
  }
}

it("bounds outcome polling by real time while performance is frozen", async () => {
  const cancelWatchdog = clearTimeout;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  const frozen = performance.now();
  const failure = new Error("The native outcome never arrived.");
  const started = process.hrtime.bigint();
  let release = false;
  const polling = until(() => { if (!release) throw failure; }).then(() => undefined, (error: unknown) => error);
  // This native watchdog releases a broken poller so failed-first evidence
  // cannot leave an infinite loop behind. It does not advance the fake clock.
  const watchdog = nativeTimer(() => { release = true; }, 3_000);
  try {
    expect(await polling).toBe(failure);
    const elapsed = Number(process.hrtime.bigint() - started) / 1_000_000;
    expect(elapsed).toBeGreaterThanOrEqual(2_000);
    expect(elapsed).toBeLessThan(3_000);
    expect(performance.now()).toBe(frozen);
  } finally {
    release = true;
    cancelWatchdog(watchdog);
    await polling;
  }
});

/** Wire records are treated as untrusted data, including deliberate stale and malformed reports. */
function record(value: unknown): value is { readonly type?: unknown; readonly line?: unknown; readonly method?: unknown; readonly args?: unknown } {
  return typeof value === "object" && value !== null;
}

/** Observe the native producer before pacing its actual SDK delivery on the controlled shell clock. */
function produced(observed: Observation, label: string): boolean {
  return observed.received.some(value => {
    if (!record(value) || value.type !== "command" || value.method !== "setKeyImage" || !Array.isArray(value.args)) return false;
    const args: readonly unknown[] = value.args;
    const picture = args[1];
    return typeof picture === "string" && text(picture).includes(label);
  });
}

/** A new native worker can produce its replay without advancing the old execution's grace clock. */
async function pacedPush(p: Awaited<ReturnType<typeof installed>>, label: string, kind: Parameters<typeof deckSource>[1]) {
  await writeFile(p.module, deckSource(label, kind));
  const pushing = pushCommand(p);
  cleanup.push(() => pushing);
  // A fresh CLI push builds and analyzes the deck before this native worker
  // can produce output. Its construction budget is separate from the frozen
  // retirement clock and the default two-second outcome waits.
  await until(() => { expect(observations.workers.some(worker => produced(worker, `${label}0`))).toBe(true); }, 15_000);
  await vi.advanceTimersByTimeAsync(5);
  const result = await pushing;
  expect(result.code).toBe(0);
  const id = await readCurrent(p.original.folder);
  const worker = observations.workers.findLast(observed => produced(observed, `${label}0`));
  if (id === undefined || worker === undefined) throw new Error("A successful push must select a native worker and complete build.");
  return { id, worker };
}

/** The acknowledgement budget an in-process push grants the shell; only the controlled clock spends it. */
const PUSH_BUDGET_MS = 2_000;

/** The shell's retirement grace: settlement may take this long on the clock its deadline timers run on. */
const RUN_SETTLE_MS = 1_000;

/**
 * Real time the late-settlement regression allows for its delayed `settle` to
 * be reached. The delay itself is `RUN_SETTLE_MS + 100`, so this leaves about
 * two seconds of slack for a slow runner while still failing before the
 * five-second test timeout when `settle` is never called.
 */
const LATE_SETTLE_BOUND_MS = 3_000;

/**
 * Run the rest of a test on one controlled clock. The shell reads
 * `Date.now` when retirement begins and again when settlement starts, then
 * waits out the remainder of the grace on `setTimeout`; an in-process push
 * measures its budget with `performance.now`. Binding `Date.now` to the
 * faked `performance` clock leaves only the test's explicit advances to spend
 * either budget; `until` and other native waits keep their own real bounds.
 *
 * Between explicit advances `Date.now` stands still, and while the test runs
 * it falls further behind real time. A test that compares `Date.now` with a
 * stamp another process wrote from its real clock, such as a CLI push, would
 * therefore see skew that grows with the test's own duration; such comparisons
 * must stay on stamps the shell and the CLI both take from the real clock.
 *
 * Wall-clock stamps from `new Date()` stay real. CLI pushes run in another
 * process and write their wall-clock stamps from its real clock; request
 * identity does not depend on those stamps.
 * `afterEach` restores real timers and `Date.now`.
 */
function useControlledClock(): void {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  const base = Date.now();
  const origin = performance.now();
  vi.spyOn(Date, "now").mockImplementation(() => base + Math.trunc(performance.now() - origin));
}

/**
 * Push in process with its acknowledgement budget on the test's controlled
 * clock. The push polls on native timers, so held prune I/O or slow native
 * worker start-up would otherwise spend the budget in real time and turn the
 * shell's later answer into "no shell answered".
 */
function controlledPush(p: Awaited<ReturnType<typeof installed>>) {
  if (!vi.isFakeTimers()) throw new Error("An in-process push needs the test's controlled clock.");
  return pushDeck({ deckModule: p.module, outDir: p.outDir, profileName: "Sentinel", timeoutMs: PUSH_BUDGET_MS });
}

/** Pointer and request publication are independent of activation while a predecessor is settling. */
async function pendingSelection(p: Awaited<ReturnType<typeof installed>>, previous: string): Promise<string> {
  let selected: string | undefined;
  // Selection is published only after the new CLI build and read analysis;
  // it is not an acknowledgement or execution-settlement deadline.
  await until(async () => {
    selected = await readCurrent(p.original.folder);
    expect(selected).not.toBe(previous);
    expect(selected).toBeDefined();
    const request = await readJson<{ readonly id: string }>(join(p.original.folder, "request.json"));
    expect(request?.id).toBe(selected);
  }, 15_000);
  if (selected === undefined) throw new Error("A pending push must publish its selection.");
  return selected;
}

/** Mounted state can precede the producer's answer; release its controlled poll only after the exact request outcome is published. */
async function answeredPush(p: Awaited<ReturnType<typeof installed>>, id: string, pushing: ReturnType<typeof pushDeck>) {
  await until(async () => {
    const request = await readJson<{ readonly id: string; readonly requestId: string }>(join(p.original.folder, "request.json"));
    const response = await readJson<PushResponse>(join(p.original.folder, "response.json"));
    expect(request?.id).toBe(id);
    expect(response?.id).toBe(id);
    expect(response?.protocol).toBe(PROTOCOL);
    expect(response?.requestId).toBe(request?.requestId);
  });
  await vi.advanceTimersByTimeAsync(25);
  return pushing;
}

/** Native outcome, then one sample, releases a retiring generation without waiting on elapsed wall time. */
async function finishRetiring(worker: Observation): Promise<void> {
  await until(() => { expect(queries(worker).length).toBeGreaterThan(0); });
  worker.worker.postMessage({ test: "finish", id: 0, outcome: "resolve" });
  await until(() => { expect(lines(worker)).toContain("DONE:0:resolve"); });
  await vi.advanceTimersByTimeAsync(10);
  await worker.exit;
  expect(worker.worker.threadId).toBe(-1);
}

/** Logs are side effects of the real action, not predictions from the count implementation. */
function lines(observed: Observation): string[] {
  return observed.received.filter(record).filter(value => value.type === "log" && typeof value.line === "string").map(value => String(value.line));
}

/** One fresh report request is the ordered barrier behind all previously forwarded inputs. */
function queries(observed: Observation): readonly { readonly value: unknown; readonly at: number }[] {
  return observed.sent.filter(({ value }) => record(value) && value.type === "openRuns");
}

/** Decode what the SDK seam actually received, without snapshots or hardware. */
function text(image: string | undefined): string {
  return Buffer.from(image?.split(",")[1] ?? "", "base64").toString("utf8");
}

/** Each generated project has explicit, controllable actions and no app or credential access. */
function deckSource(label: string, kind: "gated" | "serial" | "exclusive" | "idle" | "expected" = "gated", report: "normal" | "missing" | "malformed" | "stale" = "normal"): string {
  return `
    import { parentPort } from 'node:worker_threads';
    import { action, at, defineActions, defineDeck, defineFeed, defineSource, key, page, state } from '@liquideck/core';
    const label = ${JSON.stringify(label)};
    const gates = new Map();
    const source = defineSource({ name: 'sentinel-source', shape: { n: 'integer' }, fetch: () => new Promise(() => {}) });
    const feed = defineFeed({ name: 'sentinel-feed', shape: { n: 'integer' }, keep: 1, connect: ({signal}) => new Promise(resolve => {
      signal.addEventListener('abort', () => { console.info('FEED_CLOSED'); resolve(); }, {once:true});
    }) });
    ${report === "normal" ? "" : `
      const originalPost = parentPort.postMessage.bind(parentPort);
      parentPort.postMessage = message => {
        if (message.type !== 'openRuns') return originalPost(message);
        ${report === "missing" ? "return;" : report === "malformed" ? "return originalPost({...message, count: undefined});" : "return originalPost({...message, id: message.id - 1, count: 0});"}
      };
    `}
    parentPort.on('message', message => {
      if (message.test === 'finish') gates.get(message.id)?.(message.outcome);
      if (message.test === 'crash') process.exit(17);
      if (message.test === 'block') { console.info('BLOCKED'); Atomics.wait(new Int32Array(message.buffer), 0, 0); }
      if (message.test === 'leak') { setInterval(() => console.info('LEAK_TICK'), 10); }
      if (message.test === 'output') {
        parentPort.postMessage({type:'command',id:987654,method:'setKeyImage',args:['key','OBSOLETE_OLD_IMAGE']});
        parentPort.postMessage({type:'command',id:987655,method:'showDevicePage',args:['sentinel',0]});
      }
      if (message.type === 'reply' && (message.id === 987654 || message.id === 987655)) console.info('OLD_OUTPUT_ACK:' + message.id);
    });
    const count = state({initial:0, on:{add:n => n + 1}});
    let nextId = 0;
    const { write } = defineActions(${kind === "exclusive" ? "{exclusive:true}," : ""} {
      write: action(async (id, {signal}) => {
        console.info('START:' + id);
        signal.addEventListener('abort', () => console.info('ABORT:' + id), {once:true});
        ${kind === "expected" ? "console.info('DONE:' + id); return;" : `
          const outcome = await new Promise(resolve => gates.set(id, resolve));
          console.info('DONE:' + id + ':' + outcome);
          if (outcome === 'reject') throw new Error('SENTINEL_REJECTION');
          ${kind === "serial" ? "if (id === 0) return write(1);" : ""}
          return count.add();
        `}
      }${kind === "expected" ? ", {expect: () => source.patch(() => ({n:1}))}" : ""})
    });
    export default defineDeck({device:13, pages:[page('Home', [at(0,0,key({
      read:view => ({n:view.state(count), source:view.data(source), feed:view.data(feed)}),
      show:({n}) => ({type:'text',x:20,y:20,children:[label + n]}),
      tap:() => [count.add()${kind === "idle" ? "" : ", write(nextId++)"}]
    }))])]});
  `;
}

/** Install only on a recording seam; build and watcher execution remain the real consumed implementation. */
async function installed(kind: Parameters<typeof deckSource>[1] = "gated", report: Parameters<typeof deckSource>[2] = "normal") {
  const temporary = fileURLToPath(new URL("../../../../temp/", import.meta.url));
  await mkdir(temporary, { recursive: true });
  const root = await mkdtemp(join(temporary, "settling-"));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "home"));
  const fixture = fileURLToPath(new URL("../../../../fixtures/counter-only/node_modules", import.meta.url));
  await symlink(fixture, join(root, "node_modules"), "dir");
  await writeFile(join(root, "package.json"), JSON.stringify({ name: "Sentinel", type: "module" }));
  const module = join(root, "deck.ts");
  const outDir = join(root, "out");
  await writeFile(module, deckSource("OLD", kind, report));
  const original = await buildDeck({ deckModule: module, outDir, profileName: "Sentinel" });
  await writeCurrent(original.folder, original.id);
  await original.release();
  const images: string[] = [];
  const logs: string[] = [];
  const pages: number[] = [];
  const alerts: string[] = [];
  let events: AppListeners | undefined;
  let onImage: (image: string) => Promise<void> = () => Promise.resolve();
  const app: StreamDeckApp = {
    listen(next) { events = next; },
    setKeyImage(_slot, image) { images.push(image); return onImage(image); },
    setSliceImage() { return Promise.resolve(); },
    showDevicePage(_device, index) { pages.push(index); return Promise.resolve(); },
    alertSlot(slot) { alerts.push(slot); return Promise.resolve(); },
  };
  const shell = await startShell(app, { folder: original.folder, profileKey: original.profileKey, env: { HOME: join(root, "home"), PATH: "/usr/bin:/bin:/usr/sbin:/sbin" }, log: line => { logs.push(line); } });
  cleanup.push(() => shell.stop());
  const listeners = events;
  if (listeners === undefined) throw new Error("The shell must listen before installed slots arrive.");
  const slot: SlotAppearance = { slot: "key", kind: "key", deviceId: "sentinel", coordinates: { row: 0, column: 0 }, pageIndex: 0 };
  listeners.slotAppeared(slot);
  await until(() => { expect(text(images.at(-1))).toContain("OLD0"); });
  const old = observations.workers.at(-1);
  if (old === undefined) throw new Error("A mounted deck must own its worker.");
  return {
    root, module, outDir, original, old, shell, listeners, slot, images, logs, pages, alerts,
    tap() { listeners.keyDown(slot.slot); listeners.keyUp(slot.slot); },
    onImage(callback: (image: string) => Promise<void>) { onImage = callback; },
    async candidate(label = "NEW") {
      await writeFile(module, deckSource(label, "idle"));
      return buildDeck({ deckModule: module, outDir, profileName: "Sentinel" });
    },
    async select(id: string) {
      await writeCurrent(original.folder, id);
      await until(async () => { const status = await readStatus(original.folder); expect(status?.id, JSON.stringify({ status, logs })).toBe(id); expect(status?.state).toBe("running"); });
    },
  };
}

// Real timers on purpose: this test never fakes the clock. Outcomes are
// released by explicit messages to the worker and awaited through native
// polling in `until`; the grace deadline is not what is under test, and the
// test has extra time for worker startup under concurrent workspace checks.
it.each(["resolve", "reject"] as const)("lets a retired predecessor execution %s, keeps the successor usable, and disposes the real old worker", async outcome => {
  const p = await installed();
  p.tap();
  await until(() => { expect(lines(p.old)).toContain("START:0"); });
  const candidate = await p.candidate();
  await p.select(candidate.id);
  p.tap();
  await until(() => { expect(text(p.images.at(-1))).toContain("NEW1"); });
  const currentImages = [...p.images];
  p.old.worker.postMessage({ test: "output" });
  await until(() => { expect(lines(p.old)).toContain("OLD_OUTPUT_ACK:987654"); expect(lines(p.old)).toContain("OLD_OUTPUT_ACK:987655"); });
  expect(p.images).toEqual(currentImages);
  expect(lines(p.old)).not.toContain("ABORT:0");
  expect(lines(p.old).filter(line => line.startsWith("START:"))).toEqual(["START:0"]);
  p.old.worker.postMessage({ test: "finish", id: 0, outcome });
  await p.old.exit;
  expect(lines(p.old)).toContain(`DONE:0:${outcome}`);
  expect(lines(p.old)).not.toContain("ABORT:0");
  expect(p.old.worker.threadId).toBe(-1);
  expect(p.images.filter(image => text(image).includes("OLD"))).toHaveLength(2);
  expect(p.pages).toEqual([]);
  expect(p.logs.some(line => line.includes("showDevicePage was not sent") && line.includes("retired"))).toBe(true);
  const reply = p.old.sent.find(({ value }) => record(value) && value.type === "reply" && "id" in value && value.id === 987655)?.value;
  expect(reply).toHaveProperty("error");
  expect(p.logs.some(line => line.includes("did not settle within"))).toBe(false);
  const later = await p.candidate("LATER");
  await p.select(later.id);
  expect(text(p.images.at(-1))).toContain("LATER0");
}, 15_000);

// Real timers on purpose: settlement here follows the executions' own
// outcomes, which the test releases explicitly through the real worker, so the
// order of real outcomes is what is under test, not a deadline on a faked clock.
it.each(["serial", "gated", "exclusive"] as const)("waits for real %s executions, including superseded abort-ignoring work, until actual settlement", async kind => {
  const p = await installed(kind);
  p.tap();
  await until(() => { expect(lines(p.old)).toContain("START:0"); });
  if (kind !== "serial") {
    p.tap();
    await until(() => { expect(lines(p.old)).toContain("START:1"); });
  }
  if (kind === "exclusive") {
    expect(lines(p.old)).toContain("ABORT:0");
    p.old.worker.postMessage({ test: "finish", id: 1, outcome: "resolve" });
    await until(() => { expect(lines(p.old)).toContain("DONE:1:resolve"); });
  }
  const candidate = await p.candidate();
  await p.select(candidate.id);
  await until(() => { expect(queries(p.old).length).toBeGreaterThan(0); });
  expect(p.old.exited).toBe(false);
  p.old.worker.postMessage({ test: "finish", id: 0, outcome: "resolve" });
  if (kind === "serial") await until(() => { expect(lines(p.old)).toContain("START:1"); });
  if (kind !== "exclusive") {
    await until(() => { expect(lines(p.old)).toContain("DONE:0:resolve"); });
    expect(p.old.exited).toBe(false);
    p.old.worker.postMessage({ test: "finish", id: 1, outcome: "reject" });
  }
  await p.old.exit;
  expect(p.old.worker.threadId).toBe(-1);
  expect(lines(p.old)).toContain("DONE:0:resolve");
  expect(lines(p.old)).not.toContain("ABORT:1");
  if (kind === "serial") expect(lines(p.old)).toContain("START:1");
  expect(text(p.images.at(-1))).toContain("NEW0");
  expect(p.logs.some(line => line.includes("did not settle within"))).toBe(false);
});

// Regression for #423: settlement that starts more than the grace of real
// time after retirement began must still measure the grace on the controlled
// clock that runs its deadline timer, rather than finding it already spent.
it("measures the grace on the controlled clock when settlement starts late in real time", async () => {
  useControlledClock();
  const p = await installed();
  p.tap();
  await until(() => { expect(lines(p.old)).toContain("START:0"); });
  const candidate = await p.candidate();
  // eslint-disable-next-line @typescript-eslint/unbound-method -- The saved method is called with its actual worker receiver.
  const settle = DeckWorker.prototype.settle;
  const late = Promise.withResolvers<undefined>();
  vi.spyOn(DeckWorker.prototype, "settle").mockImplementation(async function (this: DeckWorker, shutdown: AbortSignal) {
    await new Promise<void>(resolve => { nativeTimer(resolve, RUN_SETTLE_MS + 100); });
    late.resolve(undefined);
    return settle.call(this, shutdown);
  });
  await writeCurrent(p.original.folder, candidate.id);
  // As in `pacedPush`, the successor's native replay is delivered on the controlled clock.
  await until(() => { expect(observations.workers.some(worker => worker !== p.old && produced(worker, "NEW0"))).toBe(true); });
  await vi.advanceTimersByTimeAsync(5);
  await until(async () => { const status = await readStatus(p.original.folder); expect(status?.id).toBe(candidate.id); expect(status?.state).toBe("running"); });
  // The delayed `settle` runs on native time, which the controlled clock does
  // not advance, so this wait carries its own real-time bound and fails with a
  // clear message when `settle` is never reached.
  let watchdog: ReturnType<typeof nativeTimer> | undefined;
  const bound = new Promise<never>((_resolve, reject) => {
    watchdog = nativeTimer(() => { reject(new Error(`The delayed settle was not reached within ${String(LATE_SETTLE_BOUND_MS)}ms of real time.`)); }, LATE_SETTLE_BOUND_MS);
  });
  try { await Promise.race([late.promise, bound]); }
  finally { nativeClearTimer(watchdog); }
  await finishRetiring(p.old);
  expect(lines(p.old)).not.toContain("ABORT:0");
  expect(p.logs.some(line => line.includes("did not settle within"))).toBe(false);
  expect(text(p.images.at(-1))).toContain("NEW0");
});

// Grace tests that fake `Date` itself, `new Date()` included, do so from the
// moment the grace matters. No push runs in them, so no wall-clock stamp is
// compared with another process, and every reading the shell takes follows
// the same faked clock as its deadline timers.
it.each(["responsive", "unresponsive"] as const)("keeps %s hung work until exactly the one-second grace bound, then owns stop and native termination", async response => {
  const p = await installed();
  p.tap();
  await until(() => { expect(lines(p.old)).toContain("START:0"); });
  const candidate = await p.candidate();
  if (response === "unresponsive") {
    p.old.worker.postMessage({ test: "block", buffer: new SharedArrayBuffer(4) });
    await until(() => { expect(lines(p.old)).toContain("BLOCKED"); });
  }
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  await p.select(candidate.id);
  await until(() => { expect(queries(p.old).length).toBeGreaterThan(0); });
  const start = queries(p.old)[0]?.at;
  if (start === undefined) throw new Error("Retirement must obtain a fresh report.");
  await vi.advanceTimersByTimeAsync(999);
  expect(p.old.exited).toBe(false);
  expect(p.old.sent.filter(({ value }) => record(value) && value.type === "stop")).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  await until(() => { expect(p.old.sent.filter(({ value }) => record(value) && value.type === "stop")).toHaveLength(1); });
  const stop = p.old.sent.find(({ value }) => record(value) && value.type === "stop");
  expect(stop?.at).toBe(start + 1_000);
  if (response === "unresponsive") await vi.advanceTimersByTimeAsync(250);
  await p.old.exit;
  expect(p.old.terminatedAt).toBe(start + (response === "unresponsive" ? 1_250 : 1_000));
  expect(p.old.worker.threadId).toBe(-1);
  expect(lines(p.old).some(line => line.startsWith("DONE:"))).toBe(false);
  vi.useRealTimers();
});

it.each(["idle", "expected"] as const)("adds no grace delay for an %s predecessor with pending sources, a feed and a leaked timer", async kind => {
  const p = await installed(kind);
  if (kind === "expected") { p.tap(); await until(() => { expect(lines(p.old)).toContain("DONE:0"); }); }
  p.old.worker.postMessage({ test: "leak" });
  await until(() => { expect(lines(p.old)).toContain("LEAK_TICK"); });
  const candidate = await p.candidate();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  const at = Date.now();
  await p.select(candidate.id);
  await p.old.exit;
  expect(p.old.terminatedAt).toBe(at);
  expect(p.old.worker.threadId).toBe(-1);
  expect(lines(p.old)).toContain("FEED_CLOSED");
  expect(queries(p.old).length).toBeGreaterThan(0);
  vi.useRealTimers();
});

it("does not restart the grace when an asked-for serial result starts near the retirement deadline", async () => {
  const p = await installed("serial");
  p.tap();
  await until(() => { expect(lines(p.old)).toContain("START:0"); });
  const candidate = await p.candidate();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  await p.select(candidate.id);
  await until(() => { expect(queries(p.old).length).toBeGreaterThan(0); });
  const at = Date.now();
  await vi.advanceTimersByTimeAsync(999);
  p.old.worker.postMessage({ test: "finish", id: 0, outcome: "resolve" });
  await until(() => { expect(lines(p.old)).toContain("START:1"); });
  expect(p.old.exited).toBe(false);
  expect(lines(p.old)).not.toContain("ABORT:1");
  await vi.advanceTimersByTimeAsync(1);
  await p.old.exit;
  expect(p.old.terminatedAt).toBe(at + 1_000);
  expect(lines(p.old)).toContain("START:1");
  expect(lines(p.old)).toContain("ABORT:1");
  expect(lines(p.old)).not.toContain("ABORT:0");
  expect(p.logs).toContain("The replaced deck did not settle within its one-second grace; stopping it.");
  expect(p.old.worker.threadId).toBe(-1);
  vi.useRealTimers();
});

it.each(["missing", "malformed", "stale"] as const)("never treats a %s run report as zero", async report => {
  const p = await installed("idle", report);
  const candidate = await p.candidate();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  await p.select(candidate.id);
  await until(() => { expect(queries(p.old).length).toBeGreaterThan(0); });
  const at = Date.now();
  await vi.advanceTimersByTimeAsync(999);
  expect(p.old.exited).toBe(false);
  expect(p.old.terminatedAt).toBeUndefined();
  await vi.advanceTimersByTimeAsync(1);
  await p.old.exit;
  expect(p.old.terminatedAt).toBe(at + 1_000);
  vi.useRealTimers();
});

it("ignores unsolicited incomplete run reports while active and after disposal", async () => {
  const p = await installed("idle");
  // An uncorrelated packet cannot authorize retirement or disrupt current
  // input, including when both its id and the pending query are absent.
  expect(() => p.old.worker.emit("message", { type: "openRuns", count: 0 })).not.toThrow();
  p.tap();
  await until(() => { expect(text(p.images.at(-1))).toContain("OLD1"); });
  const candidate = await p.candidate();
  await p.select(candidate.id);
  await p.old.exit;
  expect(() => p.old.worker.emit("message", { type: "openRuns", count: 0 })).not.toThrow();
  p.tap();
  await until(() => { expect(text(p.images.at(-1))).toContain("NEW1"); });
  expect(p.old.worker.threadId).toBe(-1);
});

it("takes a fresh ordered report behind queued old input, rather than a cached or stale zero", async () => {
  const p = await installed();
  const candidate = await p.candidate();
  const buffer = new SharedArrayBuffer(4);
  const blocking = new Int32Array(buffer);
  p.old.worker.postMessage({ test: "block", buffer });
  await until(() => { expect(lines(p.old)).toContain("BLOCKED"); });
  p.tap();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  await p.select(candidate.id);
  await until(() => { expect(queries(p.old).length).toBeGreaterThan(0); });
  // Inject a preceding query's stale reply while native FIFO input is still
  // blocked. Its zero cannot stand in for the retirement query's answer.
  p.old.worker.emit("message", { type: "openRuns", id: 0, count: 0 });
  await vi.advanceTimersByTimeAsync(100);
  expect(p.old.exited).toBe(false);
  Atomics.store(blocking, 0, 1); Atomics.notify(blocking, 0);
  await until(() => { expect(lines(p.old)).toContain("START:0"); });
  const query = queries(p.old)[0]?.value;
  if (!record(query) || !("id" in query)) throw new Error("Retirement must request a correlated run report.");
  // The matching report follows both queued input and retire. Its count
  // must include that execution; neither an old zero nor retirement can
  // stand in for observing its actual outcome.
  await until(() => {
    expect(p.old.received).toContainEqual({ type: "openRuns", id: query.id, count: 1, pending: true, saving: false });
  });
  expect(lines(p.old)).not.toContain("ABORT:0");
  expect(p.old.exited).toBe(false);
  p.old.worker.postMessage({ test: "finish", id: 0, outcome: "resolve" });
  await until(() => { expect(lines(p.old)).toContain("DONE:0:resolve"); });
  await vi.advanceTimersByTimeAsync(10);
  await p.old.exit;
  expect(lines(p.old)).not.toContain("ABORT:0");
  expect(text(p.images.at(-1))).toContain("NEW0");
  vi.useRealTimers();
});

it.each(["shutdown", "crash"] as const)("owns both workers when %s interrupts a drain, and does not wait out the grace", async interruption => {
  const p = await installed();
  p.tap();
  await until(() => { expect(lines(p.old)).toContain("START:0"); });
  const candidate = await p.candidate();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  await p.select(candidate.id);
  await until(() => { expect(queries(p.old).length).toBeGreaterThan(0); });
  const current = observations.workers.at(-1);
  if (current === undefined || current === p.old) throw new Error("The replacement must own a fresh native worker.");
  const at = Date.now();
  if (interruption === "shutdown") { await p.shell.stop(); await current.exit; expect(current.worker.threadId).toBe(-1); }
  else { p.old.worker.postMessage({ test: "crash" }); }
  await p.old.exit;
  expect(Date.now()).toBe(at);
  expect(p.old.worker.threadId).toBe(-1);
  vi.useRealTimers();
  if (interruption === "crash") {
    const later = await p.candidate("RECOVERED");
    await p.select(later.id);
    expect(text(p.images.at(-1))).toContain("RECOVERED0");
  }
});

it("refuses an incompatible fixed shell contract without retiring the old execution or changing its images", async () => {
  const p = await installed();
  p.tap();
  await until(() => { expect(lines(p.old)).toContain("START:0"); });
  await until(() => { expect(text(p.images.at(-1))).toContain("OLD1"); });
  const images = [...p.images];
  const candidate = await p.candidate();
  // The preceding contract must stay incompatible as the active protocol advances.
  await writeJson(join(candidate.folder, candidate.id, "build.json"), { protocol: PROTOCOL - 1, profileKey: candidate.profileKey });
  await writeCurrent(candidate.folder, candidate.id);
  await until(async () => { const status = await readStatus(candidate.folder); expect(status?.id).toBe(candidate.id); expect(status?.state).toBe("refused"); });
  expect(await readCurrent(candidate.folder)).toBe(p.original.id);
  expect(p.images).toEqual(images);
  expect(queries(p.old)).toEqual([]);
  expect(p.old.exited).toBe(false);
  expect(lines(p.old)).not.toContain("ABORT:0");
  p.old.worker.postMessage({ test: "finish", id: 0, outcome: "resolve" });
  await until(() => { expect(lines(p.old)).toContain("DONE:0:resolve"); expect(text(p.images.at(-1))).toContain("OLD2"); });
  p.tap();
  await until(() => { expect(text(p.images.at(-1))).toContain("OLD3"); });
  expect(p.old.exited).toBe(false);
});

it("a replay refusal restores the old execution and state without retiring it", async () => {
  const p = await installed();
  p.tap();
  await until(() => { expect(lines(p.old)).toContain("START:0"); expect(text(p.images.at(-1))).toContain("OLD1"); });
  const candidate = await p.candidate();
  const sdk = Promise.withResolvers<undefined>();
  p.onImage(image => text(image).includes("NEW") ? sdk.promise : Promise.resolve());
  await writeCurrent(candidate.folder, candidate.id);
  await until(() => { expect(text(p.images.at(-1))).toContain("NEW0"); });
  expect(queries(p.old)).toEqual([]);
  expect(lines(p.old)).not.toContain("ABORT:0");
  sdk.reject(new Error("SENTINEL_REPLAY_REFUSAL"));
  await until(async () => { const status = await readStatus(candidate.folder); expect(status?.id).toBe(candidate.id); expect(status?.state).toBe("refused"); });
  expect(await readCurrent(candidate.folder)).toBe(p.original.id);
  expect(text(p.images.at(-1))).toContain("OLD1");
  expect(p.old.exited).toBe(false);
  expect(queries(p.old)).toEqual([]);
  p.old.worker.postMessage({ test: "finish", id: 0, outcome: "resolve" });
  await until(() => { expect(text(p.images.at(-1))).toContain("OLD2"); });
  p.tap();
  await until(() => { expect(text(p.images.at(-1))).toContain("OLD3"); expect(lines(p.old)).toContain("START:1"); });
  expect(p.old.exited).toBe(false);
  expect(lines(p.old)).not.toContain("ABORT:0");
  expect(lines(p.old)).not.toContain("FEED_CLOSED");
});

it("preserves repeated real pushes published while acknowledged predecessors are still settling", async () => {
  useControlledClock();
  const p = await installed();
  p.tap();
  await until(() => { expect(lines(p.old)).toContain("START:0"); expect(produced(p.old, "OLD1")).toBe(true); });
  await vi.advanceTimersByTimeAsync(5);
  const b = await pacedPush(p, "B", "gated");
  p.tap();
  await until(() => { expect(lines(b.worker)).toContain("START:0"); expect(produced(b.worker, "B1")).toBe(true); });
  await vi.advanceTimersByTimeAsync(5);
  expect(text(p.images.at(-1))).toContain("B1");
  expect(p.old.exited).toBe(false);
  await writeFile(p.module, deckSource("C", "gated"));
  const pushingC = pushCommand(p);
  cleanup.push(() => pushingC);
  const cId = await pendingSelection(p, b.id);
  await access(join(p.original.folder, cId, "build.json"));
  await finishRetiring(p.old);
  const c = await pushingC;
  await pruningReceipt("safe-pruning-cli-C", p, c);
  expect(c.code).toBe(0);
  expect((await readStatus(p.original.folder))?.id).toBe(cId);
  expect((await readStatus(p.original.folder))?.state).toBe("running");
  expect(text(p.images.at(-1))).toContain("C0");
  const cWorker = observations.workers.at(-1);
  if (cWorker === undefined) throw new Error("C must run in its own native worker.");
  p.tap();
  await until(() => { expect(lines(cWorker)).toContain("START:0"); expect(produced(cWorker, "C1")).toBe(true); });
  await vi.advanceTimersByTimeAsync(5);
  expect(text(p.images.at(-1))).toContain("C1");
  await writeFile(p.module, deckSource("D", "idle"));
  const pushingD = pushCommand(p);
  cleanup.push(() => pushingD);
  const dId = await pendingSelection(p, cId);
  await finishRetiring(b.worker);
  const d = await pushingD;
  await pruningReceipt("safe-pruning-cli-D", p, d);
  expect(d.code).toBe(0);
  expect(text(p.images.at(-1))).toContain("D0");
  await finishRetiring(cWorker);
  expect((await pushCommand(p)).code).toBe(0);
  const builds = (await readdir(p.original.folder)).filter(name => /^[a-f0-9]{64}$/.test(name));
  expect(builds.sort()).toEqual([cId, dId].sort());
  expect(p.old.exited).toBe(true);
  expect(b.worker.exited).toBe(true);
  expect(cWorker.exited).toBe(true);
}, 30_000);

it.each(["new", "previously accepted"] as const)("preserves a %s complete publication before its pointer/request selection", async publication => {
  useControlledClock();
  const p = await installed("idle");
  const a = await pacedPush(p, "A", "gated");
  await p.old.exit;
  p.tap();
  await until(() => { expect(lines(a.worker)).toContain("START:0"); });
  const b = await pacedPush(p, "B", "idle");
  const cSource = publication === "new" ? deckSource("C", "idle") : deckSource("OLD", "idle");
  await writeFile(p.module, cSource);
  const published = Promise.withResolvers<undefined>();
  const release = Promise.withResolvers<undefined>();
  let held = false;
  pruningGate.beforeRemove = path => {
    if (!held && dirname(String(path)) === p.original.folder && basename(String(path)).startsWith(".build-")) {
      held = true; published.resolve(undefined); return release.promise;
    }
    return Promise.resolve();
  };
  const pushingC = controlledPush(p);
  cleanup.push(async () => { release.resolve(undefined); await pushingC; });
  await published.promise;
  const cId = publication === "previously accepted" ? p.original.id : (await readdir(p.original.folder)).find(id => /^[a-f0-9]{64}$/.test(id) && id !== p.original.id && id !== a.id && id !== b.id);
  if (cId === undefined) throw new Error("A complete C must be visible before selection.");
  expect(await readCurrent(p.original.folder)).toBe(b.id);
  await access(join(p.original.folder, cId, "build.json"));
  await finishRetiring(a.worker);
  // A fresh unchanged push crosses B's serialized cleanup without selecting C.
  // C's producer already captured its complete module before this source edit.
  await writeFile(p.module, deckSource("B", "idle"));
  const barrier = await pushCommand(p);
  await pruningReceipt(`safe-pruning-before-selection-${publication.replaceAll(" ", "-")}`, p, { barrier, cId });
  expect(barrier.code).toBe(0);
  await expect(access(join(p.original.folder, cId, "build.json"))).resolves.toBeUndefined();
  await writeFile(p.module, cSource);
  release.resolve(undefined);
  await until(() => { expect(observations.workers.some(worker => produced(worker, publication === "new" ? "C0" : "OLD0") && worker !== p.old)).toBe(true); });
  await vi.advanceTimersByTimeAsync(5);
  const result = await answeredPush(p, cId, pushingC);
  await pruningReceipt(`safe-pruning-selected-${publication.replaceAll(" ", "-")}`, p, result);
  expect(result.code).toBe(0);
  expect(await readCurrent(p.original.folder)).toBe(cId);
  expect((await readStatus(p.original.folder))?.state).toBe("running");
  await b.worker.exit;
  expect(b.worker.worker.threadId).toBe(-1);
}, 30_000);

it("permits republishing an obsolete accepted build while its older storage awaits prune I/O", async () => {
  useControlledClock();
  const p = await installed("idle");
  const a = await pacedPush(p, "A", "gated");
  await p.old.exit;
  p.tap();
  await until(() => { expect(lines(a.worker)).toContain("START:0"); });
  const b = await pacedPush(p, "B", "idle");
  const removing = Promise.withResolvers<undefined>();
  const release = Promise.withResolvers<undefined>();
  let held = false;
  pruningGate.beforeRemove = path => {
    if (!held && String(path).startsWith(p.original.folder) && String(path).includes(p.original.id)) {
      held = true; removing.resolve(undefined); return release.promise;
    }
    return Promise.resolve();
  };
  cleanup.push(() => { release.resolve(undefined); return Promise.resolve(); });
  await finishRetiring(a.worker);
  await removing.promise;
  await writeFile(p.module, deckSource("OLD", "idle"));
  const pushingC = controlledPush(p);
  cleanup.push(async () => { release.resolve(undefined); await pushingC; });
  const cId = await pendingSelection(p, b.id);
  expect(cId).toBe(p.original.id);
  // A producer must reach publication/selection while removal I/O is still
  // held, including when it republishes the very same content hash.
  await access(join(p.original.folder, cId, "build.json"));
  // The removal stays held for longer than the push's whole budget in real
  // time. The request is already published, so only the shell's answer, not
  // elapsed I/O time, may decide the push's outcome.
  await new Promise<void>(resolve => { nativeTimer(resolve, PUSH_BUDGET_MS + 100); });
  release.resolve(undefined);
  const result = await answeredPush(p, cId, pushingC);
  await pruningReceipt("safe-pruning-prune-io", p, { cId, result });
  expect(result.code).toBe(0);
  await until(() => { expect(observations.workers.some(worker => worker !== p.old && produced(worker, "OLD0"))).toBe(true); });
  expect(await readCurrent(p.original.folder)).toBe(cId);
  expect((await readStatus(p.original.folder))?.state).toBe("running");
  await b.worker.exit;
  expect(a.worker.worker.threadId).toBe(-1);
  expect(b.worker.worker.threadId).toBe(-1);
}, 30_000);

it("retains the previous accepted build after its worker crashes before a later replacement", async () => {
  useControlledClock();
  const p = await installed("idle");
  const b = await pacedPush(p, "B", "idle");
  await p.old.exit;
  b.worker.worker.postMessage({ test: "crash" });
  await b.worker.exit;
  await until(async () => { const status = await readStatus(p.original.folder); expect(status?.id).toBe(b.id); expect(status?.state).toBe("refused"); });
  const c = await pacedPush(p, "C", "idle");
  expect((await pushCommand(p)).code).toBe(0);
  const builds = (await readdir(p.original.folder)).filter(name => /^[a-f0-9]{64}$/.test(name));
  expect(builds.sort()).toEqual([b.id, c.id].sort());
  expect(b.worker.worker.threadId).toBe(-1);
  expect(text(p.images.at(-1))).toContain("C0");
}, 30_000);
