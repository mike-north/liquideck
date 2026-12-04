/**
 * The accepted reaction design's lifecycle cases through the real worker
 * boundary and an emulated app. The recording world is a local file; no
 * service, device or real account participates.
 */
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { emulateStreamDeckApp, profileLayout, type AppListeners } from "@liquideck/stream-deck-app";
import { afterEach, expect, it, vi } from "vitest";
import { packDeck } from "../../src/pack/pack-deck.js";
import { DeckWorker, startShell } from "../../src/live/shell.js";
import { pushDeck } from "../../src/live/push.js";
import type { ProfileKey } from "../../src/live/live-folder.js";
import { useTemporaryHome } from "../temporary-home.js";

useTemporaryHome();
/** Analysis failures affect continuity, never whether a valid deck can build. */
const analysis = vi.hoisted(() => ({ fail: false }));
vi.mock("../../src/live/reaction-identity.js", async importOriginal => {
  const original = await importOriginal<typeof import("../../src/live/reaction-identity.js")>();
  return { ...original, readingIdentities: (...args: Parameters<typeof original.readingIdentities>) => {
    if (analysis.fail) throw new Error("sentinel analysis failure");
    return original.readingIdentities(...args);
  } };
});
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => { analysis.fail = false; vi.restoreAllMocks(); vi.useRealTimers(); for (const stop of cleanup.splice(0).reverse()) await stop(); });
/** Poll native I/O without spending the deliberately frozen retirement grace. */
const nativeTimer = setTimeout;
const nativeClear = clearTimeout;
const nativeNow = performance.now.bind(performance);
/** Freeze the retirement deadline while native worker/replay I/O keeps progressing. */
function holdGrace(): void {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const deadline = setTimeout;
  const cancelDeadline = clearTimeout;
  vi.spyOn(globalThis, "setTimeout").mockImplementation((...args: Parameters<typeof setTimeout>) => (typeof args[1] === "number" && args[1] > 250 && args[1] <= 1_000) ? deadline(...args) : nativeTimer(...args));
  vi.spyOn(globalThis, "clearTimeout").mockImplementation(timer => { cancelDeadline(timer); nativeClear(timer); });
}
/** Await observable state rather than assuming a worker's startup speed. */
async function until(assertion: () => void | Promise<void>): Promise<void> {
  const deadline = nativeNow() + 15_000;
  for (;;) {
    try { await assertion(); return; }
    catch (error) {
      if (nativeNow() >= deadline) throw error;
      await new Promise<void>(resolve => { nativeTimer(resolve, 5); });
    }
  }
}

/** Controlled world and worker barriers keep lifecycle tests independent of image timing. */
interface SourceOptions {
  /** Model a queued data callback ahead of retirement/stop in an unresponsive predecessor. */
  readonly lifecycleAfterEntry?: string;
  /** Deliver an independent feed transition after this file appears. */
  readonly eventAfter?: string;
  /** Give both builds a page action at the same control. */
  readonly navigation?: boolean;
  /** Source fetches wait until this file exists. */
  readonly waitFor?: string;
  /** Each completed fetch records its served value at this path. */
  readonly report?: string;
  /** Keep a reaction's execution open so disposal cannot hide duplicates. */
  readonly holdRun?: boolean;
  /** Delay the released answer, independently of commitment, until this file exists. */
  readonly releaseUntil?: string;
  /** Enable manual entry and actions whose results record completion. */
  readonly presses?: boolean;
  /** Requested executions queue behind this file, exposing their retirement grace. */
  readonly finishUntil?: string;
  /** A faulty predecessor can retire but fail to send its barrier answer. */
  readonly noRetireReply?: boolean;
  /** Save a withheld real history reply for late-delivery verification. */
  readonly historyReplyTo?: string;
  /** Use the real source cadence while a controlled host clock drives poll wakeups. */
  readonly cadenceMs?: number;
  /** Change the helper behind an unchanged reaction read wrapper. */
  readonly invertDerived?: boolean;
  /** Explicitly requested run results may navigate only while their build still owns input. */
  readonly navigateAfterRun?: boolean;
  /** Hold the surface wake-up after an accepted run produces navigation. */
  readonly holdNavigationDraw?: boolean;
  /** Hold a refused command reply until stop reaches the worker. */
  readonly replyAfterStop?: boolean;
  /** Clock-derived state must not turn a stale cached report into a new observation. */
  readonly clock?: boolean;
  /** Default names must refer to the authored call site, not a build's chunk path. */
  readonly unnamed?: boolean;
  /** A valid spec factory whose returned read is not statically resolved. */
  readonly specFactory?: boolean;
  /** Persisted input exercises cold-start provenance without any writes. */
  readonly kept?: boolean;
  /** A file-triggered process exit exercises a predecessor failure during preparation. */
  readonly crashWhen?: string;
  /** Fail precisely while producing the retire reply. */
  readonly crashDuringRetire?: boolean;
  /** Hold a real reply while another push is requested. */
  readonly retireUntil?: string;
}

/** Each build records its identity; port receipts acknowledge commit and kept-data ownership separately. */
function source(label: string, input: string, output: string, options: SourceOptions = {}): string {
  const away = options.navigation === true || options.navigateAfterRun === true ? `, page("away", [at(0, 0, key({
    show: () => ({ type: "text", x: 72, y: 72, children: [${JSON.stringify(label + " away")}] }),
  }))])` : "";
  const dataDefinition = options.eventAfter !== undefined
    ? `defineFeed({ name: "mode", shape: { on: "boolean" }, keep: 1, connect: async ({emit}) => {
      emit({on:false});
      while (!existsSync(${JSON.stringify(options.eventAfter)})) await new Promise(resolve => setTimeout(resolve, 5));
      emit({on:true});
      await new Promise(() => {});
    } })`
    : options.kept === true
    ? 'defineKeptSource({ name: "mode", shape: { on: "boolean" }, initial: { on: true } })'
    : `defineSource({ name: "mode", shape: { on: "boolean" }, cadenceMs: ${String(options.cadenceMs ?? 20)}, fetch: async () => {
  while (${JSON.stringify(options.waitFor ?? "")} && !existsSync(${JSON.stringify(options.waitFor ?? "")})) await new Promise(resolve => setTimeout(resolve, 5));
  if (${JSON.stringify(options.crashWhen ?? "")} && existsSync(${JSON.stringify(options.crashWhen ?? "")})) { parentPort?.postMessage({ type: "failed", reason: "sentinel predecessor crash" }); console.info("CRASH:" + ${JSON.stringify(label)}); process.exit(1); }
  const value = JSON.parse(await readFile(${JSON.stringify(input)}, "utf8"));
  if (${JSON.stringify(options.report ?? "")}) await writeFile(${JSON.stringify(options.report ?? "")}, JSON.stringify(value));
  if (${JSON.stringify(options.report ?? "")}) console.info("FETCH:" + ${JSON.stringify(label)} + ":" + String(value.on));
  return value;
} })`;
  return `
import { appendFile, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { parentPort } from "node:worker_threads";
import { getEventListeners } from "node:events";
import { STREAM_DECK_PLUS_XL, action, at, defineActions, defineDeck, defineSource, defineFeed, defineKeptSource, key, page, reaction, showPage, state } from "@liquideck/core";
if (parentPort) {
  if (${String(options.replyAfterStop === true)}) {
    const handlers = getEventListeners(parentPort, "message");
    for (const handler of handlers) parentPort.removeListener("message", handler);
    const replies = [];
    const postBeforeStop = parentPort.postMessage.bind(parentPort);
    let idleReport;
    let refusalReceived = false;
    let stopping = false;
    parentPort.postMessage = message => {
      if (message.type === "openRuns" && message.count === 0 && !refusalReceived) { idleReport = message; return; }
      postBeforeStop(message);
    };
    parentPort.on("message", message => {
      const deliver = value => { for (const handler of handlers) handler.call(parentPort, value); };
      if (message?.type === "reply" && message.error && !stopping) {
        replies.push(message); refusalReceived = true;
        if (idleReport) postBeforeStop(idleReport);
        return;
      }
      if (message?.type === "stop") stopping = true;
      deliver(message);
      if (message?.type === "stop") for (const reply of replies) deliver(reply);
    });
  }
  if (${JSON.stringify(options.lifecycleAfterEntry ?? "")}) {
    const handlers = getEventListeners(parentPort, "message");
    for (const handler of handlers) { parentPort.removeListener("message", handler); }
    parentPort.on("message", message => {
      const deliver = () => { for (const handler of handlers) handler.call(parentPort, message); };
      const lifecycle = message?.type === "handover" ? message.method : message?.type;
      if (lifecycle !== "retire" && lifecycle !== "stop") { deliver(); return; }
      console.info("LIFECYCLE-WAIT:" + lifecycle);
      // This queued data callback resumes before the lifecycle message.
      // Native termination can dispose the worker without releasing either.
      void (async () => {
        while (!existsSync(${JSON.stringify(options.lifecycleAfterEntry ?? "")})) await new Promise(resolve => setTimeout(resolve, 5));
        while (!(await readFile(${JSON.stringify(output)}, "utf8")).includes(${JSON.stringify(label)})) await new Promise(resolve => setTimeout(resolve, 5));
        deliver();
      })();
    });
  }
  parentPort.on("message", message => {
    if (message.type === "hold") console.info("HOLD:" + ${JSON.stringify(label)});
    if (message.type === "handover" && (message.method === "commit" || message.method === "commitWithoutHistory")) console.info("COMMIT:" + ${JSON.stringify(label)});
    if (message.type === "event" && message.method === "keyUp") console.info("INPUT:" + ${JSON.stringify(label)});
    if (message.type === "event" && message.method === "slotDisappeared" && message.args[0] === "receipt-probe") console.info("RECEIPT:" + ${JSON.stringify(label)});
  });
  const post = parentPort.postMessage.bind(parentPort);
  parentPort.postMessage = message => {
    if (message.type === "retired" && ${String(options.lifecycleAfterEntry !== undefined)}) console.info("HISTORY-SENT:" + ${JSON.stringify(label)});
    if (message.type === "stopped") console.info("STOP:" + ${JSON.stringify(label)});
    if (message.type === "retired" && ${String(options.crashDuringRetire === true)}) process.exit(1);
    if (message.type === "retired" && ${JSON.stringify(options.retireUntil ?? "")}) {
      console.info("RETIRE-WAIT:" + ${JSON.stringify(label)});
      void (async () => {
        while (!existsSync(${JSON.stringify(options.retireUntil ?? "")})) await new Promise(resolve => setTimeout(resolve, 5));
        post(message);
      })();
      return;
    }
    if (message.type === "retired" && ${String(options.noRetireReply === true)}) {
      if (${JSON.stringify(options.historyReplyTo ?? "")}) void writeFile(${JSON.stringify(options.historyReplyTo ?? "")}, JSON.stringify(message.history));
      console.info("RETIRE-WAIT"); return;
    }
    if (message.type !== "released" || !${JSON.stringify(options.releaseUntil ?? "")}) return post(message);
    console.info("RELEASE-WAIT:" + ${JSON.stringify(label)});
    void (async () => {
      while (!existsSync(${JSON.stringify(options.releaseUntil ?? "")})) await new Promise(resolve => setTimeout(resolve, 5));
      post(message);
    })();
  };
}
const data = ${dataDefinition};
const manual = state({ initial: false, on: { on: () => true } });
let tail = Promise.resolve();
const { light, asked, finished } = defineActions({
  light: action(async () => { await appendFile(${JSON.stringify(output)}, ${JSON.stringify(label + "\n")}); ${options.holdRun === true ? "await new Promise(() => {});" : ""} }),
  asked: action((id, { signal }) => {
    console.info("QUEUED:" + id);
    signal.addEventListener("abort", () => console.info("ABORT-ASK:" + id), { once: true });
    const running = tail.then(async () => {
      await appendFile(${JSON.stringify(output)}, "asked:" + ${JSON.stringify(label)} + ":" + id + "\\n");
      while (${JSON.stringify(options.finishUntil ?? "")} && !existsSync(${JSON.stringify(options.finishUntil ?? "")})) await new Promise(resolve => setTimeout(resolve, 5));
      ${options.holdNavigationDraw === true ? 'globalThis.setTimeout = () => { console.info("DRAW-HELD"); return {}; };' : ""}
      return ${options.navigateAfterRun === true ? '[finished(id), showPage("away")]' : "finished(id)"};
    });
    tail = running.then(() => undefined);
    return running;
  }),
  finished: action(async id => { await appendFile(${JSON.stringify(output)}, "finished:" + ${JSON.stringify(label)} + ":" + id + "\\n"); }),
});
let nextId = 0;
const on = view => ${options.clock === true ? "view.now.getTime() >= 0 && " : ""}${options.invertDerived === true ? "!" : ""}(view.state(manual) || ${options.eventAfter === undefined ? "view.data(data).value?.on" : "view.data(data).value?.at(-1)?.on"} || false);
const mode = key({
  read: on,
  show: active => ({ type: "text", x: 72, y: 72, children: [${JSON.stringify(label)} + (active ? " on" : " off")] }),
  ${options.navigation === true ? 'tap: showPage("away"),' : options.presses === true ? "tap: () => [manual.on(), asked(nextId++)]," : ""}
});
const spec = { ${options.unnamed === true ? "" : 'name: "mode",'} read: view => on(view) ? "on" : undefined, enter: light() };
const makeSpec = () => spec;
export default defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [at(0, 0, mode)])${away}], reactions: [reaction(${options.specFactory === true ? "makeSpec()" : "spec"})] });
`;
}

/** A disposable project entirely inside the worktree, with sentinel data and a temporary home. */
async function project() {
  const scratch = fileURLToPath(new URL("../../../../scratch/", import.meta.url));
  await mkdir(scratch, { recursive: true });
  const root = await mkdtemp(join(scratch, "reaction-project-"));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  await symlink(fileURLToPath(new URL("../../../../examples/sample-deck/node_modules", import.meta.url)), join(root, "node_modules"), "dir");
  await mkdir(join(root, "src")); await mkdir(join(root, "home"));
  await writeFile(join(root, "package.json"), JSON.stringify({ name: "reaction-deck", type: "module" }));
  const input = join(root, "input.json");
  const output = join(root, "performed.txt");
  await writeFile(input, '{"on":true}'); await writeFile(output, "");
  const deckModule = join(root, "src/deck.ts");
  await writeFile(deckModule, source("old", input, output));
  return { root, input, output, deckModule, outDir: join(root, "dist"), home: join(root, "home") };
}
type Project = Awaited<ReturnType<typeof project>>;

/** Install or restart the packed shell on a fresh emulated app. */
async function start(p: Project, ready = true, now?: () => number, initialPicture = "old on") {
  const packed = await packDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "reaction-deck" });
  const options = JSON.parse(await readFile(join(packed.stageDir, "bin/live.json"), "utf8")) as { folder: string; profileKey: ProfileKey };
  const app = emulateStreamDeckApp({ profile: profileLayout(packed.deck), collapseInstallWait: true });
  const logs: string[] = [];
  /** A pending app acknowledgement holds commitment without suspending either worker's data. */
  const barrier = { hold: !ready, entered: false, result: Promise.withResolvers<undefined>() };
  let onPage = (device: string, index: number): Promise<void> => app.showDevicePage(device, index);
  let listeners: AppListeners | undefined;
  const seam = {
    ...app,
    listen(next: AppListeners) { listeners = next; app.listen(next); },
    showDevicePage: (device: string, index: number) => onPage(device, index),
    async setKeyImage(slot: string, image: string) {
      if (barrier.hold) { barrier.entered = true; await barrier.result.promise; }
      await app.setKeyImage(slot, image);
    },
  };
  const shell = await startShell(seam, { ...options, ...(now === undefined ? {} : { now }), env: { HOME: p.home, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" }, log: line => { logs.push(line); } });
  cleanup.push(() => shell.stop());
  app.install();
  const shows = (text: string): boolean => {
    const image = app.imageAt(app.slotAt({ kind: "key", row: 0, column: 0 })) ?? "";
    return Buffer.from(image.split(",")[1] ?? "", "base64").toString("utf8").includes(text);
  };
  if (ready) await until(() => { expect(shows(initialPicture)).toBe(true); });
  // A first image can precede acknowledgement. Gate later replacement
  // output only after this original mount really owns input and kept data.
  if (ready) await until(() => {
    expect(logs).toContain("[info] COMMIT:old");
    expect(logs).toContain("[info] HOLD:old");
  });
  return { shell, app, logs, shows, barrier, folder: options.folder,
    probeReceipt: () => { listeners?.slotDisappeared("receipt-probe"); },
    onPage: (next: typeof onPage) => { onPage = next; },
  };
}

it("performs an entry once and leaves an already-on state alone across restart, push and reinstall", async () => {
  const p = await project();
  const first = await start(p);
  expect(await readFile(p.output, "utf8")).toBe("");
  await writeFile(p.input, '{"on":false}');
  await until(() => { expect(first.shows("old off")).toBe(true); });
  await writeFile(p.input, '{"on":true}');
  await until(async () => { expect(await readFile(p.output, "utf8")).toBe("old\n"); });
  await first.shell.stop();
  const restarted = await start(p);
  expect(await readFile(p.output, "utf8")).toBe("old\n");
  await writeFile(p.deckModule, source("new", p.input, p.output));
  expect((await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "reaction-deck", timeoutMs: 10_000 })).code).toBe(0);
  await until(() => { expect(restarted.shows("new on")).toBe(true); });
  expect(await readFile(p.output, "utf8")).toBe("old\n");
  await restarted.shell.stop();
  await writeFile(p.deckModule, source("old", p.input, p.output));
  const reinstalled = await start(p);
  await writeFile(p.input, '{"on":false}');
  await until(() => { expect(reinstalled.shows("old off")).toBe(true); });
  await writeFile(p.input, '{"on":true}');
  await until(async () => { expect(await readFile(p.output, "utf8")).toBe("old\nold\n"); });
}, 60_000);

it("does nothing for a candidate's first report arriving after hold", async () => {
  const p = await project();
  const current = await start(p);
  const gate = join(p.root, "fetch-ready");
  await writeFile(p.deckModule, source("late", p.input, p.output, { waitFor: gate }));
  expect((await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "reaction-deck", timeoutMs: 10_000 })).code).toBe(0);
  await until(() => { expect(current.logs).toContain("[info] HOLD:late"); });
  expect(current.shows("late off")).toBe(true);
  expect(await readFile(p.output, "utf8")).toBe("");
  await writeFile(gate, "");
  await until(() => { expect(current.shows("late on")).toBe(true); });
  expect(await readFile(p.output, "utf8")).toBe("");
  await writeFile(p.input, '{"on":false}');
  await until(() => { expect(current.shows("late off")).toBe(true); });
  await writeFile(p.input, '{"on":true}');
  await until(async () => { expect(await readFile(p.output, "utf8")).toBe("late\n"); });
}, 60_000);

it.each([["lost", false, false], ["twice", false, false], ["lost", true, false], ["twice", true, false], ["lost", false, true]] as const)("continues 30-second polls across a push without a %s entry on the shared host clock (clock: %s, unnamed: %s)", async (scenario, clock, unnamed) => {
  const p = await project();
  let now = Date.UTC(2026, 10, 2, 10, 40);
  const beginning = now;
  const firstReport = join(p.root, "old-report.json");
  await writeFile(p.input, '{"on":false}');
  await writeFile(p.deckModule, source("old", p.input, p.output, { cadenceMs: 30_000, clock, unnamed, report: firstReport }));
  const current = await start(p, true, () => now, "old off");
  await until(() => { expect(current.logs).toContain("[info] FETCH:old:false"); });
  const inputReceipts = current.logs.filter(line => line === "[info] INPUT:old").length;
  current.app.tap({ row: 0, column: 0 });
  // FIFO input follows the settled fetch's microtasks and its timestamp
  // requests, proving the predecessor's empty report was read at :00.
  await until(() => { expect(current.logs.filter(line => line === "[info] INPUT:old")).toHaveLength(inputReceipts + 1); });
  if (scenario === "lost") await writeFile(p.input, '{"on":true}');
  now = beginning + (scenario === "lost" ? 20_000 : 25_000);
  const report = join(p.root, "candidate-report.json");
  await writeFile(p.deckModule, source("candidate", p.input, p.output, { cadenceMs: 30_000, report, clock, unnamed }));
  current.barrier.hold = true;
  const pushed = pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "reaction-deck", timeoutMs: 10_000 });
  try {
    await until(async () => {
      expect(current.barrier.entered).toBe(true);
      expect(JSON.parse(await readFile(report, "utf8"))).toEqual({ on: scenario === "lost" });
    });
    await until(() => { expect(current.logs).toContain(`[info] FETCH:candidate:${String(scenario === "lost")}`); });
    // An appearance event reaches both workers while the candidate is held.
    // Its FIFO receipt follows the fetch continuation and host clock reads.
    // The unknown slot only bumps the appearance version, which costs the held
    // replay one extra pass; image-command counts here include that pass.
    current.probeReceipt();
    await until(() => { expect(current.logs).toContain("[info] RECEIPT:candidate"); });
    if (scenario === "twice") {
      await writeFile(p.input, '{"on":true}');
      now = beginning + 30_000;
      // Input wakes the host at the poll deadline, without changing deck state.
      current.app.tap({ row: 0, column: 0 });
      await until(async () => { expect(await readFile(p.output, "utf8")).toBe("old\n"); });
    }
    now = beginning + (scenario === "lost" ? 22_000 : 32_000);
  } finally { current.barrier.hold = false; current.barrier.result.resolve(undefined); }
  expect((await pushed).code).toBe(0);
  await until(() => { expect(current.logs).toContain("[info] COMMIT:candidate"); });
  // A frozen timestamp is not later than the retire snapshot. Drive the
  // first post-transfer beat before requiring the clock-derived entry.
  now += 125;
  current.app.tap({ row: 0, column: 0 });
  await until(async () => { expect(await readFile(p.output, "utf8")).toBe(scenario === "lost" ? "candidate\n" : "old\n"); });
  now = beginning + (scenario === "lost" ? 50_000 : 55_000);
  current.app.tap({ row: 0, column: 0 });
  await until(async () => {
    expect(current.shows("candidate on")).toBe(true);
    expect(JSON.parse(await readFile(report, "utf8"))).toEqual({ on: true });
  });
  expect(await readFile(p.output, "utf8")).toBe(scenario === "lost" ? "candidate\n" : "old\n");
}, 60_000);

it("starts a same-named reaction fresh when its read helper changes", async () => {
  const p = await project();
  let now = Date.UTC(2026, 10, 2, 10, 40);
  await writeFile(p.deckModule, source("old", p.input, p.output, { cadenceMs: 30_000 }));
  const current = await start(p, true, () => now);
  now += 20_000;
  await writeFile(p.deckModule, source("candidate", p.input, p.output, { invertDerived: true, cadenceMs: 30_000 }));
  expect((await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "reaction-deck", timeoutMs: 10_000 })).code).toBe(0);
  await until(() => { expect(current.shows("candidate off")).toBe(true); });
  await until(() => { expect(current.logs.filter(line => line.includes("reaction mode: starting fresh"))).toEqual(["[warn] the reaction mode: starting fresh on push: its reading changed"]); });
  expect(await readFile(p.output, "utf8")).toBe("");
}, 60_000);

it.each(["failed analysis", "unresolved read"] as const)("builds and starts fresh after %s, then reacts to later changes", async reason => {
  const p = await project();
  const current = await start(p);
  await writeFile(p.deckModule, source("candidate", p.input, p.output, { specFactory: reason === "unresolved read" }));
  analysis.fail = reason === "failed analysis";
  expect((await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "reaction-deck", timeoutMs: 10_000 })).code).toBe(0);
  await until(() => { expect(current.logs).toContain("[warn] the reaction mode: starting fresh on push: its reading could not be established"); });
  expect(await readFile(p.output, "utf8")).toBe("");
  await writeFile(p.input, '{"on":false}');
  await until(() => { expect(current.shows("candidate off")).toBe(true); });
  await writeFile(p.input, '{"on":true}');
  await until(async () => { expect(await readFile(p.output, "utf8")).toBe("candidate\n"); });
}, 60_000);


it.each(["accepted", "refused"] as const)("leaves entry authority with the predecessor during a %s replay", async outcome => {
  const p = await project();
  // Keep the predecessor's action unsettled so retirement cannot hide a
  // duplicate reaction by reclaiming its thread before the next entry.
  await writeFile(p.deckModule, source("old", p.input, p.output, { holdRun: true }));
  const current = await start(p);
  await writeFile(p.input, '{"on":false}');
  await until(() => { expect(current.shows("old off")).toBe(true); });
  const report = join(p.root, "candidate-report.json");
  await writeFile(p.deckModule, source("candidate", p.input, p.output, { report }));
  current.barrier.hold = true;
  const pushed = pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "reaction-deck", timeoutMs: 10_000 });
  try {
    await until(() => { expect(current.barrier.entered).toBe(true); });
    await writeFile(p.input, '{"on":true}');
    await until(async () => {
      expect(await readFile(p.output, "utf8")).toBe("old\n");
      expect(JSON.parse(await readFile(report, "utf8"))).toEqual({ on: true });
    });
  } finally {
    current.barrier.hold = false;
    if (outcome === "accepted") current.barrier.result.resolve(undefined);
    else current.barrier.result.reject(new Error("sentinel replay refusal"));
  }
  expect((await pushed).code).toBe(outcome === "accepted" ? 0 : 1);
  await until(() => { expect(current.shows(outcome === "accepted" ? "candidate on" : "old on")).toBe(true); });
  expect(await readFile(p.output, "utf8")).toBe("old\n");
  if (outcome === "accepted") {
    await writeFile(p.input, '{"on":false}');
    await until(() => { expect(current.shows("candidate off")).toBe(true); });
    await writeFile(p.input, '{"on":true}');
    await until(async () => { expect(await readFile(p.output, "utf8")).toBe("old\ncandidate\n"); });
  }
}, 60_000);


it.each(["data", "press"] as const)("reacts to %s between commitment and kept-data hand-over", async kind => {
  const p = await project();
  const release = join(p.root, "release-files");
  await writeFile(p.deckModule, source("old", p.input, p.output, { releaseUntil: release }));
  const current = await start(p);
  await writeFile(p.input, '{"on":false}');
  await until(() => { expect(current.shows("old off")).toBe(true); });
  await writeFile(p.deckModule, source("candidate", p.input, p.output, { presses: true }));
  const pushed = pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "reaction-deck", timeoutMs: 10_000 });
  try {
    await until(() => {
      expect(current.logs).toContain("[info] RELEASE-WAIT:old");
      expect(current.logs).toContain("[info] COMMIT:candidate");
    });
    expect(current.logs).not.toContain("[info] HOLD:candidate");
    if (kind === "data") await writeFile(p.input, '{"on":true}');
    else current.app.tap({ row: 0, column: 0 });
    await until(async () => {
      const lines = (await readFile(p.output, "utf8")).trim().split("\n").sort();
      expect(lines).toEqual(kind === "data" ? ["candidate"] : ["asked:candidate:0", "candidate", "finished:candidate:0"]);
    });
  } finally { await writeFile(release, ""); }
  expect((await pushed).code).toBe(0);
  await until(() => { expect(current.logs).toContain("[info] STOP:old"); });
  await until(() => { expect(current.shows("candidate on")).toBe(true); });
  expect((await readFile(p.output, "utf8")).trim().split("\n").sort()).toEqual(kind === "data" ? ["candidate"] : ["asked:candidate:0", "candidate", "finished:candidate:0"]);
}, 60_000);

it("keeps the predecessor responsible for presses while replay is still preparing", async () => {
  const p = await project();
  await writeFile(p.deckModule, source("old", p.input, p.output, { presses: true }));
  const current = await start(p);
  await writeFile(p.input, '{"on":false}');
  await until(() => { expect(current.shows("old off")).toBe(true); });
  await writeFile(p.deckModule, source("candidate", p.input, p.output, { presses: true }));
  current.barrier.hold = true;
  const pushed = pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "reaction-deck", timeoutMs: 10_000 });
  try {
    await until(() => { expect(current.barrier.entered).toBe(true); });
    current.app.tap({ row: 0, column: 0 });
    await until(async () => {
      expect((await readFile(p.output, "utf8")).trim().split("\n").sort()).toEqual(["asked:old:0", "finished:old:0", "old"]);
    });
  } finally { current.barrier.hold = false; current.barrier.result.resolve(undefined); }
  expect((await pushed).code).toBe(0);
  await until(() => { expect(current.logs).toContain("[info] STOP:old"); });
  await until(() => { expect(current.shows("candidate off")).toBe(true); });
  expect((await readFile(p.output, "utf8")).trim().split("\n").sort()).toEqual(["asked:old:0", "finished:old:0", "old"]);
}, 60_000);

it.each([1, 2])("lets %i asked-for serial presses finish across a push without abort", async presses => {
  const p = await project();
  const finished = join(p.root, "finish-asked");
  await writeFile(p.deckModule, source("old", p.input, p.output, { presses: true, finishUntil: finished }));
  const current = await start(p);
  await writeFile(p.input, '{"on":false}');
  await until(() => { expect(current.shows("old off")).toBe(true); });
  for (let id = 0; id < presses; id += 1) {
    current.app.tap({ row: 0, column: 0 });
    await until(() => { expect(current.logs).toContain("[info] QUEUED:" + String(id)); });
  }
  await writeFile(p.deckModule, source("candidate", p.input, p.output));
  // Freeze only after replay reaches its SDK barrier, so real worker setup
  // and image capacity cannot consume any of the predecessor's run grace.
  current.barrier.hold = true;
  const pushed = pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "reaction-deck", timeoutMs: 10_000 });
  await until(() => { expect(current.barrier.entered).toBe(true); });
  holdGrace();
  current.barrier.hold = false; current.barrier.result.resolve(undefined);
  expect((await pushed).code).toBe(0);
  expect(current.logs.some(line => line.includes("ABORT-ASK:"))).toBe(false);
  await writeFile(finished, "");
  const expected = ["old", ...Array.from({ length: presses }, (_, id) => ["asked:old:" + String(id), "finished:old:" + String(id)]).flat()].sort();
  await until(async () => { expect((await readFile(p.output, "utf8")).trim().split("\n").sort()).toEqual(expected); });
  await until(() => { expect(current.logs).toContain("[info] STOP:old"); });
  expect(current.logs.some(line => line.includes("ABORT-ASK:"))).toBe(false);
  expect(current.logs.some(line => line.includes("did not settle within its one-second grace"))).toBe(false);
  vi.restoreAllMocks(); vi.useRealTimers();
}, 60_000);

it("logs every input queued on a first mount whose replay is refused", async () => {
  const p = await project();
  const current = await start(p, false);
  await until(() => { expect(current.barrier.entered).toBe(true); });
  current.app.tap({ row: 0, column: 0 });
  current.barrier.hold = false;
  current.barrier.result.reject(new Error("sentinel first replay refusal"));
  await until(() => {
    expect(current.logs.some(line => line.includes("queued keyDown was not delivered") && line.includes("sentinel first replay refusal"))).toBe(true);
    expect(current.logs.some(line => line.includes("queued keyUp was not delivered") && line.includes("sentinel first replay refusal"))).toBe(true);
  });
  expect(current.logs.filter(line => line.includes("queued keyDown was not delivered"))).toHaveLength(1);
  expect(current.logs.filter(line => line.includes("queued keyUp was not delivered"))).toHaveLength(1);
  expect(current.logs).not.toContain("[info] COMMIT:old");
  expect(await readFile(p.output, "utf8")).toBe("");
}, 60_000);

it("logs and rejects navigation requested by serial results after their build retires", async () => {
  const p = await project();
  const finish = join(p.root, "finish-navigation");
  await writeFile(p.deckModule, source("old", p.input, p.output, { presses: true, finishUntil: finish, navigateAfterRun: true }));
  const current = await start(p);
  for (let id = 0; id < 2; id += 1) {
    current.app.tap({ row: 0, column: 0 });
    await until(() => { expect(current.logs).toContain(`[info] QUEUED:${String(id)}`); });
  }
  const pages: number[] = [];
  current.onPage((_device, index) => { pages.push(index); return Promise.resolve(); });
  await writeFile(p.deckModule, source("candidate", p.input, p.output, { navigation: true }));
  current.barrier.hold = true;
  const pushed = pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "reaction-deck", timeoutMs: 10_000 });
  await until(() => { expect(current.barrier.entered).toBe(true); });
  holdGrace();
  current.barrier.hold = false; current.barrier.result.resolve(undefined);
  expect((await pushed).code).toBe(0);
  await writeFile(finish, "");
  await until(() => { expect(current.logs).toContain("[info] STOP:old"); });
  expect(pages).toEqual([]);
  expect(current.logs).toContain("showDevicePage was not sent because its deck retired or stopped.");
  // A rejected command is observable through the hosted surface's normal
  // failure path, rather than a successful reply for a request never sent.
  expect(current.logs.some(line => line.includes("Failed to ask the device") && line.includes("showDevicePage was not sent"))).toBe(true);
  vi.restoreAllMocks(); vi.useRealTimers();
}, 60_000);

it("reports navigation from a settled run before stopping its retired worker", async () => {
  const p = await project();
  const finish = join(p.root, "finish-navigation-held-draw");
  await writeFile(p.deckModule, source("old", p.input, p.output, { presses: true, finishUntil: finish, navigateAfterRun: true, holdNavigationDraw: true }));
  const current = await start(p);
  current.app.tap({ row: 0, column: 0 });
  await until(() => { expect(current.logs).toContain("[info] QUEUED:0"); });
  const pages: number[] = [];
  current.onPage((_device, index) => { pages.push(index); return Promise.resolve(); });
  await writeFile(p.deckModule, source("candidate", p.input, p.output, { navigation: true }));
  current.barrier.hold = true;
  const pushed = pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "reaction-deck", timeoutMs: 10_000 });
  await until(() => { expect(current.barrier.entered).toBe(true); });
  holdGrace();
  current.barrier.hold = false; current.barrier.result.resolve(undefined);
  expect((await pushed).code).toBe(0);
  await writeFile(finish, "");
  await until(() => { expect(current.logs).toContain("[info] DRAW-HELD"); });
  await until(() => { expect(current.logs).toContain("[info] STOP:old"); });
  expect(pages).toEqual([]);
  expect(current.logs.some(line => line.includes("Failed to ask the device") && line.includes("showDevicePage was not sent"))).toBe(true);
}, 60_000);

it("reports a refused navigation before acknowledging worker stop", async () => {
  const p = await project();
  const finish = join(p.root, "finish-navigation");
  await writeFile(p.deckModule, source("old", p.input, p.output, { presses: true, finishUntil: finish, navigateAfterRun: true, replyAfterStop: true }));
  const current = await start(p);
  for (let id = 0; id < 2; id += 1) {
    current.app.tap({ row: 0, column: 0 });
    await until(() => { expect(current.logs).toContain(`[info] QUEUED:${String(id)}`); });
  }
  const pages: number[] = [];
  current.onPage((_device, index) => { pages.push(index); return Promise.resolve(); });
  await writeFile(p.deckModule, source("candidate", p.input, p.output, { navigation: true }));
  current.barrier.hold = true;
  const pushed = pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "reaction-deck", timeoutMs: 10_000 });
  await until(() => { expect(current.barrier.entered).toBe(true); });
  holdGrace();
  current.barrier.hold = false; current.barrier.result.resolve(undefined);
  expect((await pushed).code).toBe(0);
  await writeFile(finish, "");
  await until(() => { expect(current.logs).toContain("[info] STOP:old"); });
  expect(pages).toEqual([]);
  expect(current.logs).toContain("showDevicePage was not sent because its deck retired or stopped.");
  // A rejected command is observable through the hosted surface's normal
  // failure path, rather than a successful reply for a request never sent.
  const failure = current.logs.findIndex(line => line.includes("Failed to ask the device") && line.includes("showDevicePage was not sent"));
  expect(failure).toBeGreaterThanOrEqual(0);
  expect(failure).toBeLessThan(current.logs.indexOf("[info] STOP:old"));
  vi.restoreAllMocks(); vi.useRealTimers();
}, 60_000);

it("starts each successor reaction fresh when its predecessor withholds the retire answer", async () => {
  const sends = vi.spyOn(Worker.prototype, "postMessage");
  const p = await project();
  const replyFile = join(p.root, "late-history.json");
  const finish = join(p.root, "finish-asked");
  let now = Date.UTC(2026, 10, 2, 10, 40);
  await writeFile(p.deckModule, source("old", p.input, p.output, { presses: true, finishUntil: finish, noRetireReply: true, historyReplyTo: replyFile, cadenceMs: 30_000 }));
  const current = await start(p, true, () => now);
  current.app.tap({ row: 0, column: 0 });
  await until(() => { expect(current.logs).toContain("[info] QUEUED:0"); });
  now += 20_000;
  await writeFile(p.deckModule, source("candidate", p.input, p.output, { cadenceMs: 30_000 }));
  current.barrier.hold = true;
  const pushed = pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "reaction-deck", timeoutMs: 10_000 });
  await until(() => { expect(current.barrier.entered).toBe(true); });
  holdGrace();
  current.barrier.hold = false; current.barrier.result.resolve(undefined);
  expect((await pushed).code).toBe(0);
  await until(() => { expect(current.logs).toContain("[info] RETIRE-WAIT"); });
  expect(current.logs).not.toContain("[info] COMMIT:candidate");
  expect(current.logs.filter(line => line.includes("starting fresh"))).toEqual([]);
  const request = sends.mock.calls.findIndex(([message]: readonly [unknown, ...unknown[]]) =>
    message !== null && typeof message === "object" && "type" in message && message.type === "handover" && "method" in message && message.method === "retire");
  const previous = sends.mock.contexts[request];
  if (!(previous instanceof Worker)) throw new Error("Expected the predecessor retirement request.");
  // Preserve the shell's receiver so the late queued reply can be delivered
  // even after native termination has removed the worker's listeners.
  const receivers = previous.listeners("message");
  await until(async () => { expect(await readFile(replyFile, "utf8")).not.toBe(""); });
  now += 999;
  await vi.advanceTimersByTimeAsync(999);
  expect(current.logs).not.toContain("[info] COMMIT:candidate");
  now += 1;
  await vi.advanceTimersByTimeAsync(1);
  await until(() => {
    expect(current.logs).toContain("[info] COMMIT:candidate");
    expect(current.logs.filter(line => line.includes("reaction mode: starting fresh"))).toEqual(["[warn] the reaction mode: starting fresh on push: the predecessor did not reply within its grace"]);
  });
  expect((await readFile(p.output, "utf8")).split("\n")).not.toContain("candidate");
  const history: unknown = JSON.parse(await readFile(replyFile, "utf8"));
  for (const receive of receivers) { Reflect.apply(receive, previous, [{ type: "retired", history }]); }
  expect(current.logs.filter(line => line === "[info] COMMIT:candidate")).toHaveLength(1);
  expect(current.logs.filter(line => line.includes("reaction mode: starting fresh"))).toHaveLength(1);
  vi.restoreAllMocks(); vi.useRealTimers();
}, 60_000);


it("preserves accepted navigation during replay without sending predecessor pictures or replaying its request", async () => {
  const p = await project();
  await writeFile(p.deckModule, source("old", p.input, p.output, { navigation: true }));
  const current = await start(p);
  const requests: { readonly device: string; readonly index: number }[] = [];
  current.onPage((device, index) => { requests.push({ device, index }); return Promise.resolve(); });
  await writeFile(p.deckModule, source("candidate", p.input, p.output, { navigation: true }));
  current.barrier.hold = true;
  const pushed = pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "reaction-deck", timeoutMs: 10_000 });
  try {
    await until(() => { expect(current.barrier.entered).toBe(true); });
    current.app.tap({ row: 0, column: 0 });
    await until(() => { expect(requests.map(request => request.index)).toEqual([1]); });
    expect(current.logs).not.toContain("[info] COMMIT:candidate");
  } finally { current.barrier.hold = false; current.barrier.result.resolve(undefined); }
  expect((await pushed).code).toBe(0);
  const request = requests[0];
  if (request === undefined) throw new Error("The accepted navigation request must be preserved.");
  // Deliver the device's page answer after commitment. The candidate must
  // follow its physical index without sending the old intent a second time.
  await current.app.showDevicePage(request.device, request.index);
  await until(() => { expect(current.shows("candidate away")).toBe(true); });
  expect(requests.map(item => item.index)).toEqual([1]);
  expect(current.app.imageCommands.some(command =>
    Buffer.from(command.image.split(",")[1] ?? "", "base64").toString("utf8").includes("old away"),
  )).toBe(false);
}, 60_000);


it("starts and replaces a polled reading without a push warning", async () => {
  const p = await project();
  await writeFile(p.deckModule, source("old", p.input, p.output));
  const current = await start(p);
  expect(current.logs.filter(line => line.includes("starting fresh"))).toEqual([]);
  await writeFile(p.deckModule, source("candidate", p.input, p.output));
  expect((await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "reaction-deck", timeoutMs: 10_000 })).code).toBe(0);
  await until(() => { expect(current.logs).toContain("[info] HOLD:candidate"); expect(current.shows("candidate on")).toBe(true); });
  expect(current.logs.filter(line => line.includes("starting fresh"))).toEqual([]);
  expect(await readFile(p.output, "utf8")).toBe("");
}, 60_000);

it.each(["preparation", "retire"] as const)("logs a failed predecessor distinctly when it exits during %s", async when => {
  const p = await project(); const crash = join(p.root, "crash-old");
  await writeFile(p.deckModule, source("old", p.input, p.output, { crashWhen: crash, crashDuringRetire: when === "retire" }));
  const current = await start(p);
  await writeFile(p.deckModule, source("candidate", p.input, p.output));
  current.barrier.hold = true;
  const pushed = pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "reaction-deck", timeoutMs: 10_000 });
  await until(() => { expect(current.barrier.entered).toBe(true); });
  if (when === "preparation") {
    await writeFile(crash, "");
    await until(() => { expect(current.logs).toContain("[info] CRASH:old"); });
  }
  current.barrier.hold = false; current.barrier.result.resolve(undefined);
  expect((await pushed).code).toBe(0);
  await until(() => { expect(current.logs).toContain("[warn] the reaction mode: starting fresh on push: the predecessor failed"); });
  expect(current.logs.some(line => line.includes("did not answer retirement within its grace"))).toBe(false);
  expect(current.logs.filter(line => line.includes("reaction mode: starting fresh"))).toEqual(["[warn] the reaction mode: starting fresh on push: the predecessor failed"]);
  expect(await readFile(p.output, "utf8")).toBe("");
  await writeFile(p.input, '{"on":false}'); await until(() => { expect(current.shows("candidate off")).toBe(true); });
  await writeFile(p.input, '{"on":true}'); await until(async () => { expect(await readFile(p.output, "utf8")).toBe("candidate\n"); });
}, 60_000);


it("serializes two pushes behind the predecessor reply and carries the intermediate entry", async () => {
  const p = await project(); const gate = join(p.root, "retire-ready");
  let now = Date.UTC(2026, 10, 2, 10, 40);
  await writeFile(p.input, '{"on":false}');
  await writeFile(p.deckModule, source("old", p.input, p.output, { cadenceMs: 30_000, retireUntil: gate }));
  const current = await start(p, true, () => now, "old off");
  await writeFile(p.input, '{"on":true}'); now += 20_000;
  await writeFile(p.deckModule, source("middle", p.input, p.output, { cadenceMs: 30_000 }));
  current.barrier.hold = true;
  const middle = pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "reaction-deck", timeoutMs: 10_000 });
  await until(() => { expect(current.barrier.entered).toBe(true); });
  const request = await readFile(join(current.folder, "request.json"), "utf8");
  holdGrace(); now += 2_000; current.barrier.hold = false; current.barrier.result.resolve(undefined);
  await until(() => { expect(current.logs).toContain("[info] RETIRE-WAIT:old"); });
  expect((await middle).code).toBe(0);
  await writeFile(p.deckModule, source("last", p.input, p.output, { cadenceMs: 30_000 }));
  const last = pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "reaction-deck", timeoutMs: 10_000 });
  await until(async () => { expect(await readFile(join(current.folder, "request.json"), "utf8")).not.toBe(request); });
  expect(current.logs).not.toContain("[info] COMMIT:middle"); expect(current.logs).not.toContain("[info] COMMIT:last");
  await writeFile(gate, "");
  expect((await last).code).toBe(0);
  await until(() => { expect(current.logs).toContain("[info] COMMIT:last"); });
  await until(async () => { expect(await readFile(p.output, "utf8")).toBe("middle\n"); });
  expect(current.logs.filter(line => line.includes("starting fresh"))).toEqual([]);
  await writeFile(p.input, '{"on":false}'); now += 30_000; current.app.tap({ row: 0, column: 0 });
  await until(() => { expect(current.shows("last off")).toBe(true); });
  await writeFile(p.input, '{"on":true}'); now += 30_000; current.app.tap({ row: 0, column: 0 });
  await until(async () => { expect(await readFile(p.output, "utf8")).toBe("middle\nlast\n"); });
  vi.restoreAllMocks(); vi.useRealTimers();
}, 60_000);


it("carries unwritten kept data from a cold shell into its first replacement", async () => {
  const p = await project();
  await writeFile(p.deckModule, source("old", p.input, p.output, { kept: true }));
  const current = await start(p);
  expect(current.logs.filter(line => line.includes("starting fresh"))).toEqual([]);
  const boundary = current.logs.length;
  await writeFile(p.deckModule, source("candidate", p.input, p.output, { kept: true }));
  expect((await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "reaction-deck", timeoutMs: 10_000 })).code).toBe(0);
  await until(() => { expect(current.logs).toContain("[info] HOLD:candidate"); expect(current.shows("candidate on")).toBe(true); });
  expect(current.logs.slice(boundary).filter(line => line.includes("starting fresh"))).toEqual([]);
  expect(await readFile(p.output, "utf8")).toBe("");
}, 60_000);


it("cancels a pending retire reply on shutdown without spending its grace", async () => {
  const p = await project(); const gate = join(p.root, "late-retire");
  await writeFile(p.deckModule, source("old", p.input, p.output, { retireUntil: gate }));
  const current = await start(p);
  await writeFile(p.deckModule, source("candidate", p.input, p.output));
  current.barrier.hold = true;
  const pushing = pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "reaction-deck", timeoutMs: 10_000 });
  await until(() => { expect(current.barrier.entered).toBe(true); });
  holdGrace(); current.barrier.hold = false; current.barrier.result.resolve(undefined);
  expect((await pushing).code).toBe(0);
  await until(() => { expect(current.logs).toContain("[info] RETIRE-WAIT:old"); });
  let settled = false; const stopping = current.shell.stop().then(() => { settled = true; });
  try { await until(() => { expect(settled).toBe(true); }); }
  finally { await writeFile(gate, ""); await stopping; }
  expect(current.logs).not.toContain("[info] COMMIT:candidate");
  vi.restoreAllMocks(); vi.useRealTimers();
}, 60_000);

it("ends predecessor authority before starting fresh after a retirement timeout", async () => {
  const p = await project();
  const resume = join(p.root, "resume-predecessor");
  let now = Date.UTC(2026, 10, 2, 10, 40);
  await writeFile(p.input, '{"on":false}');
  await writeFile(p.deckModule, source("old", p.input, p.output, { eventAfter: resume, lifecycleAfterEntry: resume }));
  const current = await start(p, true, () => now, "old off");
  await writeFile(p.deckModule, source("candidate", p.input, p.output, { eventAfter: resume }));
  current.barrier.hold = true;
  const pushed = pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "reaction-deck", timeoutMs: 10_000 });
  await until(() => { expect(current.barrier.entered).toBe(true); });
  holdGrace();
  current.barrier.hold = false; current.barrier.result.resolve(undefined);
  expect((await pushed).code).toBe(0);
  await until(() => { expect(current.logs).toContain("[info] LIFECYCLE-WAIT:retire"); });
  expect(current.logs).not.toContain("[info] HISTORY-SENT:old");
  now += 1_000; await vi.advanceTimersByTimeAsync(1_000);
  await until(() => { expect(current.logs).toContain("[info] COMMIT:candidate"); });
  // The new build is committed before either connection gets the new state.
  // Resuming the old callback must not let it enter after that boundary.
  await writeFile(p.input, '{"on":true}'); await writeFile(resume, "");
  now += 125;
  await until(async () => { expect((await readFile(p.output, "utf8")).trim()).toBe("candidate"); });
  await new Promise<void>(resolve => { nativeTimer(resolve, 50); });
  expect((await readFile(p.output, "utf8")).trim()).toBe("candidate");
  expect(current.logs.filter(line => line.includes("reaction mode: starting fresh"))).toEqual([
    "[warn] the reaction mode: starting fresh on push: the predecessor did not reply within its grace",
  ]);
  vi.restoreAllMocks(); vi.useRealTimers();
}, 60_000);


it("refuses waiting and later presses when predecessor termination cannot be confirmed, without replaying them on the next push", async () => {
  const p = await project();
  await writeFile(p.deckModule, source("old", p.input, p.output, { noRetireReply: true, presses: true }));
  const current = await start(p);
  // Terminate the real thread, but withhold its completion receipt. The shell
  // must decide from the join result, not from an assumed thread exit.
  const ended = Promise.withResolvers<number>();
  const called = Promise.withResolvers<undefined>();
  // Assertion failures still own any producer that is publishing a replacement.
  let lastPush: ReturnType<typeof pushDeck> | undefined;
  // eslint-disable-next-line @typescript-eslint/unbound-method -- Preserve the native worker receiver while controlling only its result.
  const terminate = Worker.prototype.terminate;
  try {
    await writeFile(p.deckModule, source("candidate", p.input, p.output, { presses: true }));
    current.barrier.hold = true;
    const pushed = pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "reaction-deck", timeoutMs: 10_000 });
    await until(() => { expect(current.barrier.entered).toBe(true); });
    vi.spyOn(Worker.prototype, "terminate").mockImplementationOnce(function(this: Worker) {
      const nativeResult = terminate.call(this);
      called.resolve(undefined);
      return Promise.all([nativeResult, ended.promise]).then(([code]) => code);
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const deadline = setTimeout;
    const cancel = clearTimeout;
    vi.spyOn(globalThis, "setTimeout").mockImplementation((...args: Parameters<typeof setTimeout>) =>
      (typeof args[1] === "number" && args[1] > 250 && args[1] <= 1_000) || args[1] === 10_000 ? deadline(...args) : nativeTimer(...args));
    vi.spyOn(globalThis, "clearTimeout").mockImplementation(timer => { cancel(timer); nativeClear(timer); });
    current.barrier.hold = false; current.barrier.result.resolve(undefined);
    expect((await pushed).code).toBe(0);
    await until(() => { expect(current.logs).toContain("[info] RETIRE-WAIT"); });
    current.app.tap({ row: 0, column: 0 });
    await vi.advanceTimersByTimeAsync(1_000);
    await called.promise;
    // Input received during the join is held with the earlier press.
    current.app.tap({ row: 0, column: 0 });
    expect(current.logs).not.toContain("[info] INPUT:candidate");
    await vi.advanceTimersByTimeAsync(10_000);
    const refused = () => current.logs.filter(line => line.startsWith("The queued keyUp was not delivered because the reaction hand-over failed:"));
    expect(refused()).toHaveLength(2);
    current.app.tap({ row: 0, column: 0 });
    expect(refused()).toHaveLength(3);
    expect(current.logs).not.toContain("[info] COMMIT:candidate");
    expect(current.logs).not.toContain("[info] INPUT:candidate");
    expect(await readFile(p.output, "utf8")).toBe("");
    // Later confirmation permits cleanup and a subsequent build; it cannot
    // revive the failed input or give those requests to a different control.
    vi.restoreAllMocks(); vi.useRealTimers();
    await writeFile(p.deckModule, source("last", p.input, p.output, { presses: true }));
    current.barrier.entered = false;
    current.barrier.result = Promise.withResolvers<undefined>();
    current.barrier.hold = true;
    const last = lastPush = pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "reaction-deck", timeoutMs: 10_000 });
    await until(() => { expect(current.barrier.entered).toBe(true); });
    // Before the next acknowledgement, input still belongs to the refused
    // accepted build, even though another worker is staging its pictures.
    current.app.tap({ row: 0, column: 0 });
    expect(refused()).toHaveLength(4);
    current.barrier.hold = false; current.barrier.result.resolve(undefined);
    expect((await last).code).toBe(0);
    await until(() => { expect(current.logs).toContain("[info] HOLD:last"); });
    expect(current.logs).not.toContain("[info] COMMIT:last");
    ended.resolve(0);
    await until(() => { expect(current.logs).toContain("[info] COMMIT:last"); });
    expect(current.logs).not.toContain("[info] INPUT:last");
    expect(refused()).toHaveLength(4);
    current.app.tap({ row: 0, column: 0 });
    await until(async () => { expect(await readFile(p.output, "utf8")).toContain("asked:last:0\n"); });
    expect(current.logs.filter(line => line === "[info] INPUT:last")).toHaveLength(1);
  } finally {
    current.barrier.hold = false; current.barrier.result.resolve(undefined);
    ended.resolve(0);
    await lastPush;
    vi.restoreAllMocks(); vi.useRealTimers();
  }
}, 60_000);

it.each(["confirmed", "unconfirmed"] as const)("retries an unconfirmed predecessor when the accepted build is pushed again and termination stays %s", async outcome => {
  const p = await project();
  await writeFile(p.deckModule, source("old", p.input, p.output, { noRetireReply: true, presses: true }));
  const current = await start(p);
  const messages = vi.spyOn(Worker.prototype, "postMessage");
  const stops = vi.spyOn(DeckWorker.prototype, "stop");
  const ended = Promise.withResolvers<number>();
  const called = Promise.withResolvers<undefined>();
  // eslint-disable-next-line @typescript-eslint/unbound-method -- Keep the native receiver while withholding the join receipt.
  const terminate = Worker.prototype.terminate;
  try {
    await writeFile(p.deckModule, source("candidate", p.input, p.output, { presses: true }));
    current.barrier.hold = true;
    const pushed = pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "reaction-deck", timeoutMs: 10_000 });
    await until(() => { expect(current.barrier.entered).toBe(true); });
    vi.spyOn(Worker.prototype, "terminate").mockImplementationOnce(function(this: Worker) {
      const nativeResult = terminate.call(this);
      called.resolve(undefined);
      return Promise.all([nativeResult, ended.promise]).then(([code]) => code);
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const deadline = setTimeout;
    const cancel = clearTimeout;
    vi.spyOn(globalThis, "setTimeout").mockImplementation((...args: Parameters<typeof setTimeout>) =>
      (typeof args[1] === "number" && args[1] > 250 && args[1] <= 1_000) || args[1] === 10_000 ? deadline(...args) : nativeTimer(...args));
    vi.spyOn(globalThis, "clearTimeout").mockImplementation(timer => { cancel(timer); nativeClear(timer); });
    current.barrier.hold = false; current.barrier.result.resolve(undefined);
    expect((await pushed).code).toBe(0);
    await until(() => { expect(current.logs).toContain("[info] RETIRE-WAIT"); });
    await vi.advanceTimersByTimeAsync(1_000);
    await called.promise;
    await vi.advanceTimersByTimeAsync(10_000);
    current.app.tap({ row: 0, column: 0 });
    expect(current.logs.some(line => line.startsWith("The queued keyUp was not delivered because the reaction hand-over failed:"))).toBe(true);
    expect(current.logs).not.toContain("[info] COMMIT:candidate");
    const stopPosts = () => messages.mock.calls.flatMap(([message], index) =>
      (message as { type?: string }).type === "stop" ? [messages.mock.contexts[index]] : []);
    const predecessor = stopPosts()[0];
    expect(predecessor).toBeDefined();
    const previousStops = stopPosts().filter(worker => worker === predecessor).length;
    const joins = () => stops.mock.contexts.filter(owner => owner instanceof DeckWorker && owner.worker === predecessor).length;
    const previousJoins = joins();
    if (outcome === "confirmed") ended.resolve(0);
    const failures = () => current.logs.filter(line => line.includes("predecessor termination could not be confirmed"));
    expect(failures()).toHaveLength(1);
    expect((await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "reaction-deck", timeoutMs: 10_000 })).code).toBe(0);
    if (outcome === "confirmed") {
      vi.restoreAllMocks(); vi.useRealTimers();
      current.app.tap({ row: 0, column: 0 });
      await until(async () => { expect(await readFile(p.output, "utf8")).toContain("asked:candidate:0\n"); });
      expect(current.logs).toContain("[info] COMMIT:candidate");
      expect(current.logs).toContain("[warn] the reaction mode: starting fresh on push: the predecessor did not reply within its grace");
    } else {
      await until(() => { expect(joins()).toBe(previousJoins + 1); });
      expect(stopPosts().filter(worker => worker === predecessor)).toHaveLength(previousStops);
      current.app.tap({ row: 0, column: 0 });
      expect(current.logs.filter(line => line.startsWith("The queued keyUp was not delivered because the reaction hand-over failed:"))).toHaveLength(1);
      // A retry joins the same native result without a second stop request.
      const retryStopIndex = stops.mock.contexts.findLastIndex(owner => owner instanceof DeckWorker && owner.worker === predecessor);
      const retryStopOrder = stops.mock.invocationCallOrder[retryStopIndex] ?? 0;
      const timerCalls = vi.mocked(setTimeout).mock;
      await until(() => {
        expect(timerCalls.calls.filter(([, delay], index) =>
          delay === 10_000 && (timerCalls.invocationCallOrder[index] ?? 0) > retryStopOrder)).toHaveLength(1);
      });
      await vi.advanceTimersByTimeAsync(10_000);
      await until(() => { expect(failures()).toHaveLength(2); });
      expect(current.logs.filter(line => line.startsWith("The queued keyUp was not delivered because the reaction hand-over failed:"))).toHaveLength(2);
      current.app.tap({ row: 0, column: 0 });
      expect(current.logs.filter(line => line.startsWith("The queued keyUp was not delivered because the reaction hand-over failed:"))).toHaveLength(3);
      expect(current.logs).not.toContain("[info] COMMIT:candidate");
      expect(current.logs).not.toContain("[info] INPUT:candidate");
    }
  } finally {
    current.barrier.hold = false; current.barrier.result.resolve(undefined);
    ended.resolve(0);
    vi.restoreAllMocks(); vi.useRealTimers();
  }
}, 60_000);


it("reacknowledges an unchanged build without stopping a worker when no hand-over is pending", async () => {
  const p = await project();
  await writeFile(p.deckModule, source("old", p.input, p.output, { presses: true }));
  const current = await start(p);
  const messages = vi.spyOn(Worker.prototype, "postMessage");
  expect((await pushDeck({ deckModule: p.deckModule, outDir: p.outDir, profileName: "reaction-deck", timeoutMs: 10_000 })).code).toBe(0);
  expect(messages.mock.calls.filter(([message]) => (message as { type?: string }).type === "stop")).toHaveLength(0);
  current.app.tap({ row: 0, column: 0 });
  await until(async () => { expect(await readFile(p.output, "utf8")).toContain("asked:old:0\n"); });
}, 60_000);
