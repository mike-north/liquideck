/** Activation validates slot appearances and owns images across acknowledgement boundaries. */
import { barrier, cleanup, command, fileGate, holdWorker, installed, observeCommands, preparedWorker, svg, until } from "./activation-fixture.js";
import { cp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { BEAT_MS } from "@liquideck/core";
import type { SlotAppearance } from "@liquideck/stream-deck-app";
import { expect, it } from "vitest";
import { readCurrent, readStatus } from "../../src/live/live-folder.js";

it.each(["mounted", "replayed"] as const)("refuses an invalid appearance received while %s is pending, without a false CLI acknowledgement or replacing the old deck", async phase => {
  const p = await installed();
  const before = [...p.images];
  const counter = join(p.root, "src/keys/counter.tsx");
  await writeFile(counter, (await readFile(counter, "utf8")).replace("String(taps)", '"CANDIDATE"'));
  const candidateOut = join(p.root, "candidate");
  expect((await command(p.root, ["pack", p.module, "--out", candidateOut])).code).toBe(0);
  const candidateId = await readCurrent(join(candidateOut, "live"));
  if (candidateId === undefined) throw new Error("Pack must select its build.");
  const candidate = join(p.config.folder, candidateId);
  await cp(join(candidateOut, "live", candidateId), candidate, { recursive: true });
  const gate = join(p.root, "release");
  await holdWorker(join(candidate, "worker.js"), phase, gate);
  const held = barrier();
  p.onLog(line => { if (line.includes("LIFECYCLE_HELD")) held.release(); });
  const alerted = barrier();
  const releaseAlerts = barrier();
  cleanup.push(() => { releaseAlerts.release(); return Promise.resolve(); });
  p.onAlert(() => { alerted.release(); return releaseAlerts.ready; });
  const pushed = command(p.root, ["push", p.module, "--out", p.out, "--timeout", "10"]);
  await held.ready;
  p.events.slotAppeared({ ...p.slot, slot: "legacy-key", coordinates: { row: 0, column: 1 }, pageIndex: undefined });
  await writeFile(gate, "release");
  await alerted.ready;
  // The exact refusal is already visible while SDK alert delivery is pending.
  expect(await readStatus(p.config.folder)).toMatchObject({ id: candidateId, state: "refused" });
  // A never-retired predecessor leaves pictures alone. After retirement,
  // restoration redraws its current picture even without candidate exposure.
  expect(p.images).toEqual(phase === "mounted" ? before : [...before, ...before.slice(-1)]);
  releaseAlerts.release();
  const result = await pushed;
  expect(result.code).toBe(1);
  expect(result.stderr).toMatch(/page index.*reinstall/);
  expect(result.stderr).toContain("Install recovery");
  expect(result.stderr).toContain("open '");
  expect(result.stdout).not.toContain("Running deck");
  expect(await readCurrent(p.config.folder)).toBe(p.oldId);
  expect((await readStatus(p.config.folder))?.state).toBe("refused");
  p.events.slotDisappeared("legacy-key");
  p.events.keyDown(p.slot.slot);
  p.events.keyUp(p.slot.slot);
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain(">2<"); });
}, 30_000);

it("refuses an invalid appearance during an outstanding image acknowledgement and restores the old deck before reporting refusal", async () => {
  const p = await installed();
  const oldImage = p.images.at(-1)?.image;
  const counter = join(p.root, "src/keys/counter.tsx");
  await writeFile(counter, (await readFile(counter, "utf8")).replace("String(taps)", '"CANDIDATE"'));
  const sending = barrier();
  const releaseImage = barrier();
  cleanup.push(() => { releaseImage.release(); return Promise.resolve(); });
  p.onImage(image => {
    if (!svg(image).includes("CANDIDATE")) return Promise.resolve();
    sending.release();
    return releaseImage.ready;
  });
  const pushed = command(p.root, ["push", p.module, "--out", p.out, "--timeout", "10"]);
  await sending.ready;
  p.events.slotAppeared({ ...p.slot, slot: "invalid-key", coordinates: { row: 0, column: 1 }, pageIndex: 9 });
  releaseImage.release();
  const result = await pushed;
  expect(result.code).toBe(1);
  expect(result.stderr).toMatch(/page index.*reinstall/);
  expect(result.stdout).not.toContain("Running deck");
  expect(await readCurrent(p.config.folder)).toBe(p.oldId);
  expect((await readStatus(p.config.folder))?.state).toBe("refused");
  expect(p.images.at(-1)?.image).toBe(oldImage);
  p.events.slotDisappeared("invalid-key");
  p.events.keyDown(p.slot.slot);
  p.events.keyUp(p.slot.slot);
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain(">2<"); });
}, 30_000);

it("commits before bounded retirement; a later invalid appearance cannot restore the old worker or block future pushes and shutdown", async () => {
  const p = await installed((worker, root) => holdWorker(worker, "stopped", join(root, "never-release-retirement")));
  const retiring = barrier();
  p.onLog(line => { if (line.includes("LIFECYCLE_HELD")) retiring.release(); });
  const releaseAlerts = barrier();
  const alerted = barrier();
  cleanup.push(() => { releaseAlerts.release(); return Promise.resolve(); });
  p.onAlert(() => { alerted.release(); return releaseAlerts.ready; });
  const counter = join(p.root, "src/keys/counter.tsx");
  const original = await readFile(counter, "utf8");
  await writeFile(counter, original.replace("String(taps)", '"COMMITTED"'));
  const pushed = command(p.root, ["push", p.module, "--out", p.out, "--timeout", "10"]);
  await retiring.ready;
  const committed = await readStatus(p.config.folder);
  expect(committed?.state).toBe("running");
  expect(committed?.id).not.toBe(p.oldId);
  expect(svg(p.images.at(-1)?.image)).toContain("COMMITTED");
  p.events.slotAppeared({ ...p.slot, slot: "later-fault", coordinates: { row: 0, column: 1 }, pageIndex: undefined });
  expect((await pushed).code).toBe(0);
  await alerted.ready;
  expect(await readCurrent(p.config.folder)).toBe(committed?.id);
  expect(p.images.some(output => output.image === "retired-image")).toBe(false);
  releaseAlerts.release();
  await until(async () => { expect((await readStatus(p.config.folder))?.state).toBe("refused"); });
  // Repairing the later slot fault permits another ordinary push. Its progress
  // also proves the withheld old stop acknowledgement was bounded and reclaimed.
  p.events.slotDisappeared("later-fault");
  await writeFile(counter, original.replace("String(taps)", '"NEXT"'));
  expect((await command(p.root, ["push", p.module, "--out", p.out, "--timeout", "10"])).code).toBe(0);
  expect(svg(p.images.at(-1)?.image)).toContain("NEXT");
  expect(p.images.some(output => output.image === "retired-image")).toBe(false);
  await p.shell.stop();
}, 30_000);

it("validates an invalid arrival while running-status publication is deferred, before any acknowledgement commits", async () => {
  const p = await installed();
  const oldImage = p.images.at(-1)?.image;
  const preparingStatus = barrier();
  const releaseStatus = barrier();
  cleanup.push(() => { releaseStatus.release(); return Promise.resolve(); });
  fileGate.beforeWrite = (path, data) => {
    if (!String(path).includes("status.json.") || typeof data !== "string") return Promise.resolve();
    const record = JSON.parse(data) as { state?: string; id?: string };
    if (record.state !== "running" || record.id === p.oldId) return Promise.resolve();
    preparingStatus.release();
    return releaseStatus.ready;
  };
  const counter = join(p.root, "src/keys/counter.tsx");
  await writeFile(counter, (await readFile(counter, "utf8")).replace("String(taps)", '"CANDIDATE"'));
  const pushed = command(p.root, ["push", p.module, "--out", p.out, "--timeout", "10"]);
  await preparingStatus.ready;
  p.events.slotAppeared({ ...p.slot, slot: "late-legacy", coordinates: { row: 0, column: 1 }, pageIndex: undefined });
  releaseStatus.release();
  const result = await pushed;
  expect(result.code).toBe(1);
  expect(result.stdout).not.toContain("Running deck");
  expect(result.stderr).toMatch(/page index.*reinstall/);
  expect(await readCurrent(p.config.folder)).toBe(p.oldId);
  expect((await readStatus(p.config.folder))?.state).toBe("refused");
  expect(p.images.at(-1)?.image).toBe(oldImage);
  p.events.slotDisappeared("late-legacy");
  p.events.keyDown(p.slot.slot);
  p.events.keyUp(p.slot.slot);
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain(">2<"); });
}, 30_000);

it("replays a valid appearance received during status preparation and waits for its image acknowledgement", async () => {
  const p = await installed();
  const preparingStatus = barrier();
  const releaseStatus = barrier();
  const drawingNewSlot = barrier();
  const releaseImage = barrier();
  cleanup.push(() => { releaseStatus.release(); releaseImage.release(); return Promise.resolve(); });
  fileGate.beforeWrite = (path, data) => {
    if (!String(path).includes("status.json.") || typeof data !== "string") return Promise.resolve();
    const record = JSON.parse(data) as { state?: string; id?: string };
    if (record.state !== "running" || record.id === p.oldId) return Promise.resolve();
    preparingStatus.release();
    return releaseStatus.ready;
  };
  const counter = join(p.root, "src/keys/counter.tsx");
  await writeFile(counter, (await readFile(counter, "utf8")).replace("String(taps)", '"CURRENT"'));
  const pushed = command(p.root, ["push", p.module, "--out", p.out, "--timeout", "10"]);
  await preparingStatus.ready;
  p.onImage(() => {
    if (p.images.at(-1)?.slot !== "late-valid") return Promise.resolve();
    drawingNewSlot.release();
    return releaseImage.ready;
  });
  p.events.slotAppeared({ ...p.slot, slot: "late-valid", coordinates: { row: 0, column: 1 } });
  releaseStatus.release();
  await drawingNewSlot.ready;
  expect((await readStatus(p.config.folder))?.id).toBe(p.oldId);
  releaseImage.release();
  expect((await pushed).code).toBe(0);
  expect((await readStatus(p.config.folder))?.state).toBe("running");
  expect(p.images.some(output => output.slot === "late-valid")).toBe(true);
  expect(svg(p.images.findLast(output => output.slot === p.slot.slot)?.image)).toContain("CURRENT");
}, 30_000);

it("does not freshly acknowledge an unchanged worker if an invalid slot arrives during status preparation", async () => {
  const p = await installed();
  const prior = await readStatus(p.config.folder);
  const preparingStatus = barrier();
  const releaseStatus = barrier();
  const alerted = barrier();
  const releaseAlerts = barrier();
  cleanup.push(() => { releaseStatus.release(); releaseAlerts.release(); return Promise.resolve(); });
  fileGate.beforeWrite = (path, data) => {
    if (!String(path).includes("status.json.") || typeof data !== "string") return Promise.resolve();
    if ((JSON.parse(data) as { state?: string }).state !== "running") return Promise.resolve();
    preparingStatus.release();
    return releaseStatus.ready;
  };
  p.onAlert(() => { alerted.release(); return releaseAlerts.ready; });
  const pushed = command(p.root, ["push", p.module, "--out", p.out, "--timeout", "10"]);
  await preparingStatus.ready;
  p.events.slotAppeared({ ...p.slot, slot: "late-invalid", coordinates: { row: 0, column: 1 }, pageIndex: undefined });
  releaseStatus.release();
  await alerted.ready;
  expect(await readStatus(p.config.folder)).toMatchObject({ id: prior?.id, state: "refused" });
  releaseAlerts.release();
  expect((await pushed).code).toBe(1);
  expect(await readCurrent(p.config.folder)).toBe(p.oldId);
  p.events.slotDisappeared("late-invalid");
  p.events.keyDown(p.slot.slot);
  p.events.keyUp(p.slot.slot);
  await until(() => { expect(svg(p.images.at(-1)?.image)).toContain(">2<"); });
}, 30_000);

it.each(["key", "slice", "newer", "disappeared", "replaced", "stopped"] as const)("owns rejected images released after activation (%s)", async scenario => {
  const slice = scenario === "slice";
  const start = Date.parse("2026-11-02T10:40:00Z");
  let now = start;
  // The worker has just one time-driven change, followed by a still image.
  const p = await installed(observeCommands, root => writeFile(join(root, "src/deck.ts"), `
    import { at, defineDeck, key, page, state, stripLayer, STREAM_DECK_PLUS_XL } from '@liquideck/core';
    const changed = state({ initial: false, on: { replace: () => true } });
    const picture = { type: 'animate', start: new Date(${String(start + BEAT_MS)}), duration: 0,
      translate: [[0, 0], [0, 20]], children: [{ type: 'text', x: 72, y: 72, children: ['buffered'] }] };
    const control = key({ read: view => view.state(changed), tap: changed.replace(),
      show: newer => newer ? { type: 'text', x: 72, y: 72, children: ['newer'] } : picture });
    export default defineDeck({ device: STREAM_DECK_PLUS_XL,
      ${slice ? "pages: [page('Home', [])], strip: stripLayer({ show: () => picture })," : "pages: [page('Home', [at(0, 0, control)])],"}
    });`), undefined, false, () => now);

  const slot: SlotAppearance = slice ? { ...p.slot, slot: "owned-slice", kind: "dial" } : p.slot;
  const first = barrier();
  const staged = barrier();
  cleanup.push(() => { first.release(); staged.release(); return Promise.resolve(); });
  const attempts: { picture: string; at: number }[] = [];
  let visible: string | undefined;
  /** Only a successful SDK result changes the picture observed by the test. */
  async function send(image: string): Promise<void> {
    const art = svg(image);
    const picture = art.includes(">newer<") ? "newer" : art.includes("translate(0 20)") ? "settled" : "initial";
    attempts.push({ picture, at: performance.now() });
    if (attempts.length === 1) await first.ready;
    if (attempts.length === 2) await staged.ready;
    if (scenario === "key" || slice) {
      if (attempts.length === 3 || attempts.length === 5) throw new Error("released SDK image rejected");
      if (attempts.length === 4) throw new Error("released SDK disconnected");
    }
    visible = picture;
  }
  if (slice) p.onSliceImage((_slot, image) => send(image));
  else p.onImage(send);
  p.events.slotAppeared(slot);
  await until(() => { expect(attempts.map(attempt => attempt.picture)).toEqual(["initial"]); });
  now += BEAT_MS;
  const produced = slice ? "SLICE_PRODUCED" : "FRAME_PRODUCED";
  await until(() => { expect(p.logs.filter(line => line.includes(produced))).toHaveLength(2); });
  expect(attempts).toHaveLength(1);

  first.release();
  await until(async () => { expect((await readStatus(p.config.folder))?.state).toBe("running"); });
  await until(() => { expect(attempts.map(attempt => attempt.picture)).toEqual(["initial", "settled"]); });
  expect(visible).toBe("initial");
  if (scenario === "replaced") {
    // A held SDK result can arrive after the active generation has changed.
    await writeFile(p.module, `
      import { at, defineDeck, key, page, STREAM_DECK_PLUS_XL } from '@liquideck/core';
      export default defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page('Home', [at(0, 0,
        key({ show: () => ({ type: 'text', x: 72, y: 72, children: ['newer'] }) }),
      )])] });`);
    const pushed = command(p.root, ["push", p.module, "--out", p.out]);
    cleanup.push(() => pushed);
    expect((await pushed).code).toBe(0);
    expect(visible).toBe("newer");
    expect((await readStatus(p.config.folder))?.id).not.toBe(p.oldId);
  }
  const rejectedAt = performance.now();
  staged.fail(new Error("released SDK image rejected"));
  await until(() => { expect(p.logs.some(line => line.includes("released SDK image rejected"))).toBe(true); });

  if (scenario === "key" || slice) {
    await expect.poll(() => visible, { timeout: 3_000 }).toBe("settled");
    expect(attempts.map(attempt => attempt.picture)).toEqual(["initial", "settled", "settled", "settled", "settled", "settled"]);
    expect((attempts[2]?.at ?? 0) - rejectedAt).toBeGreaterThanOrEqual(250);
    for (const [index, attempt] of attempts.slice(3).entries()) {
      expect(attempt.at - (attempts[index + 2]?.at ?? 0)).toBeGreaterThanOrEqual(250);
    }
    expect(p.logs.filter(line => line.includes("released SDK image rejected"))).toHaveLength(1);
    expect(p.logs.filter(line => line.includes("released SDK disconnected"))).toHaveLength(1);
    return;
  }
  if (scenario === "newer") {
    p.events.keyDown(slot.slot);
    p.events.keyUp(slot.slot);
    await until(() => { expect(visible).toBe("newer"); });
  } else if (scenario === "disappeared") p.events.slotDisappeared(slot.slot);
  else if (scenario === "stopped") await p.shell.stop();
  await sleep(350);
  expect(attempts.map(attempt => attempt.picture)).toEqual(scenario === "newer" || scenario === "replaced" ? ["initial", "settled", "newer"] : ["initial", "settled"]);
}, 30_000);

it("commits a continuing animation after its finite initial SDK replay, and later push and shutdown progress with later frames still unacknowledged", async () => {
  const p = await installed();
  const counter = join(p.root, "src/keys/counter.tsx");
  const code = (await readFile(counter, "utf8"))
    .replace("{ Words, key, state }", "{ Breathe, Words, key, state }")
    .replace('<Words text={String(taps)} />', '<Breathe period={500}><Words text="ANIMATING" /></Breathe>');
  await writeFile(counter, code);
  await observeCommands(await preparedWorker(p));
  let produced = 0;
  p.onLog(line => { if (line.includes("FRAME_PRODUCED")) produced += 1; });
  const acknowledgements: ReturnType<typeof barrier>[] = [];
  let releasing = false;
  cleanup.push(() => { releasing = true; for (const ack of acknowledgements) ack.release(); return Promise.resolve(); });
  p.onImage(image => {
    if (!svg(image).includes("ANIMATING") || releasing) return Promise.resolve();
    const ack = barrier();
    acknowledgements.push(ack);
    return ack.ready;
  });
  const pushed = command(p.root, ["push", p.module, "--out", p.out]);
  await until(() => { expect(acknowledgements).toHaveLength(1); });
  const firstFrame = produced;
  await until(() => { expect(produced).toBeGreaterThan(firstFrame); });
  // A fresh frame is already waiting while the initial SDK send is held.
  // Progress must depend on that finite replay, not on the producer stopping.
  expect((await readStatus(p.config.folder))?.id).toBe(p.oldId);
  acknowledgements[0]?.release();
  expect((await pushed).code).toBe(0);
  await until(() => { expect(acknowledgements.length).toBeGreaterThan(1); });
  acknowledgements[1]?.fail(new Error("sentinel queued SDK refusal"));
  await until(() => { expect(p.logs.some(line => line.includes("sentinel queued SDK refusal"))).toBe(true); });
  expect((await readStatus(p.config.folder))?.state).toBe("running");
  const ongoing = produced;
  expect((await command(p.root, ["push", p.module, "--out", p.out])).code).toBe(0);
  await until(() => { expect(produced).toBeGreaterThan(ongoing); });
  // Neither later SDK acknowledgement nor manual suspension of the animation
  // is necessary to process another request or reclaim the running worker.
  await p.shell.stop();
  expect(p.pageRequests).toEqual([]);
}, 30_000);

it.each(["current", "status"] as const)("navigation survives a press during %s preparation, follows its physical index and keeps later input/reload aligned", async gap => {
  const p = await installed(undefined, root => writeFile(join(root, "src/deck.ts"), `
    import { STREAM_DECK_PLUS_XL, at, defineDeck, key, page, showPage } from '@liquideck/core';
    import { counter } from './keys/counter.js';
    const next = (target: string) => key({show:()=>({type:'text',x:30,y:40,children:['Navigate']}),tap:showPage(target)});
    export default defineDeck({device:STREAM_DECK_PLUS_XL,pages:[
      page('Home',[at(0,0,counter()),at(0,1,next('Away'))]),
      page('Away',[at(0,0,counter()),at(0,1,next('Home'))])
    ]});`));
  const navigation: SlotAppearance = { ...p.slot, slot: "navigation", coordinates: { row: 0, column: 1 } };
  p.events.slotAppeared(navigation);
  await until(() => { expect(p.images.some(output => output.slot === navigation.slot)).toBe(true); });
  const counter = join(p.root, "src/keys/counter.tsx");
  const code = await readFile(counter, "utf8");
  await writeFile(counter, code.replace("String(taps)", '"C" + String(taps)'));
  await observeCommands(await preparedWorker(p));
  const preparing = barrier();
  const releaseMetadata = barrier();
  const releasePage = barrier();
  cleanup.push(() => { releaseMetadata.release(); releasePage.release(); return Promise.resolve(); });
  let candidateDrew = false;
  let armed = true;
  p.onImage(image => { if (svg(image).includes(">C0<")) candidateDrew = true; return Promise.resolve(); });
  p.onPage(() => releasePage.ready);
  if (gap === "current") {
    fileGate.beforeRead = path => {
      if (!armed || !candidateDrew || String(path) !== join(p.config.folder, "current")) return Promise.resolve();
      armed = false;
      preparing.release();
      return releaseMetadata.ready;
    };
  } else {
    fileGate.beforeWrite = (path, data) => {
      if (!armed || !String(path).includes("status.json.") || typeof data !== "string") return Promise.resolve();
      const record = JSON.parse(data) as { state?: string; id?: string };
      if (record.state !== "running" || record.id === p.oldId) return Promise.resolve();
      armed = false;
      preparing.release();
      return releaseMetadata.ready;
    };
  }
  const pushed = command(p.root, ["push", p.module, "--out", p.out, "--timeout", "10"]);
  await preparing.ready;
  p.events.keyDown(navigation.slot);
  p.events.keyUp(navigation.slot);
  // The accepted deck owns this press until acknowledgement. Its page
  // request is live work, even though candidate pictures are being prepared.
  await until(() => { expect(p.pageRequests.map(request => request.pageIndex)).toEqual([1]); });
  // Force a real cache-version retry as well as the metadata gap. The
  // accepted surface already remembers its asked-for page; repainting it
  // cannot reconstruct this request.
  p.events.slotAppeared({ ...p.slot, slot: "late-home-key", coordinates: { row: 0, column: 2 } });
  releaseMetadata.release();
  p.events.slotDisappeared(p.slot.slot);
  p.events.slotDisappeared(navigation.slot);
  p.events.slotDisappeared("late-home-key");
  const away = { ...p.slot, slot: "away-counter", pageIndex: 1 };
  const back = { ...navigation, slot: "away-navigation", pageIndex: 1 };
  p.events.slotAppeared(away);
  p.events.slotAppeared(back);
  releasePage.release();
  expect((await pushed).code).toBe(0);
  p.events.keyDown(away.slot);
  p.events.keyUp(away.slot);
  await until(() => { expect(svg(p.images.findLast(output => output.slot === away.slot)?.image)).toContain(">C1<"); });
  p.events.keyDown(back.slot);
  p.events.keyUp(back.slot);
  await until(() => { expect(p.pageRequests.map(request => request.pageIndex)).toEqual([1, 0]); });
  p.events.slotDisappeared(away.slot);
  p.events.slotDisappeared(back.slot);
  const home = { ...p.slot, slot: "home-counter" };
  p.events.slotAppeared(home);
  p.events.slotAppeared({ ...navigation, slot: "home-navigation" });
  await until(() => { expect(svg(p.images.findLast(output => output.slot === home.slot)?.image)).toContain(">C0<"); });
  await writeFile(counter, code.replace("String(taps)", '"D" + String(taps)'));
  expect((await command(p.root, ["push", p.module, "--out", p.out, "--timeout", "10"])).code).toBe(0);
  expect(p.pageRequests.map(request => request.pageIndex)).toEqual([1, 0]);
  p.events.keyDown(home.slot);
  p.events.keyUp(home.slot);
  await until(() => { expect(svg(p.images.findLast(output => output.slot === home.slot)?.image)).toContain(">D1<"); });
}, 30_000);
