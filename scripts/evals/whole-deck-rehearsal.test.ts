/** The synthetic rehearsal's expected pictures follow its written behavior, not recorded output. */
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import type { LoadedDeck } from "../fixtures/deck.ts";
import { loadDeck } from "../fixtures/load-deck.ts";
import { createWholeDeckFixture } from "./whole-deck-fixture.ts";
import { readWholeDeckMapping } from "./whole-deck-mapping.ts";
import { observeWholeDeck } from "./whole-deck-observer.ts";
import { inScoringZone } from "./truth.ts";

const temporary: string[] = [];
afterEach(async () => { await Promise.all(temporary.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))); });

/** Changed-deck controls outside the baseline group always use the actual loader. */
const loadFreshDeck = loadDeck;

describe("a no-model whole-deck recording-world rehearsal", () => {
  /** The unedited rehearsal cases share module handles, while every mount owns its state. */
  let consumer: LoadedDeck;
  /** A baseline package installation must outlive all uses of its native module handles. */
  let consumerDirectory: string;
  beforeAll(async () => {
    const fixture = await createWholeDeckFixture();
    consumerDirectory = fixture.dir;
    consumer = await loadFreshDeck(fixture.project, join(fixture.dir, "baseline.mjs"));
  });
  afterAll(async () => { await rm(consumerDirectory, { recursive: true, force: true }); });
  /** Only this group's unedited source contract can use the baseline; case files stay independent. */
  const loadDeck: typeof loadFreshDeck = () => Promise.resolve(consumer);

  /** Authored bytes and mounted local state stay independent even when handles can be shared. */
  it("keeps rehearsal fixture edits and mounted state private", async () => {
    const changed = await createWholeDeckFixture(); temporary.push(changed.dir);
    const untouched = await createWholeDeckFixture(); temporary.push(untouched.dir);
    const text = await readFile(join(untouched.project, "src/deck.ts"), "utf8");
    await writeFile(join(changed.project, "src/deck.ts"), "changed deck");
    await writeFile(changed.mappingFile, "changed mapping");
    expect(await readFile(join(untouched.project, "src/deck.ts"), "utf8")).toBe(text);
    const loaded = await loadDeck(untouched.project, join(untouched.dir, "isolation.mjs"));
    const admitted = await readWholeDeckMapping(untouched.mappingFile, untouched.project, loaded);
    const first = await loaded.startDeck(loaded.deck, { at: "2026-11-02T10:40" });
    await first.key(0, 5).tap();
    if (first.flipTo === undefined || first.advance === undefined) throw new Error("Synthetic navigation and clock missing.");
    await first.flipTo("Home");
    await first.advance(60_000);
    const second = await loaded.startDeck(loaded.deck, { at: "2026-11-02T10:40" });
    expect(admitted.mapping.sources).toHaveLength(7);
    expect(second.page).toBe("Work");
    expect(second.key(0, 5).texts).toEqual(["…", "past due waiting"]);
    expect(second.key(3, 6).texts).toEqual(["10:40", "Mon 2 Nov"]);
    expect(second.fired).toEqual([]);
  });

  it("retains every supported part with actual lifecycle, signed dial, expected-patch, first-failure and full-picture evidence", async () => {
    const fixture = await createWholeDeckFixture(); temporary.push(fixture.dir);
    const result = await inScoringZone(async () => {
      const loaded = await loadDeck(fixture.project, join(fixture.dir, "deck.mjs"));
      const admitted = await readWholeDeckMapping(fixture.mappingFile, fixture.project, loaded);
      return observeWholeDeck(loaded, admitted);
    });
    expect(result.questions).toHaveLength(23);
    const parts = result.questions.flatMap((question) => question.parts);
    expect(parts).toHaveLength(74);
    expect(parts.filter((part) => part.status === "observed")).toHaveLength(71);
    expect(parts.filter((part) => part.status === "unobserved").map((part) => part.id)).toEqual(["RT14.fires.1", "RT16.fires.1", "RT19.fires.1"]);
    const question = (id: string) => {
      const found = result.questions.find((entry) => entry.id === id);
      if (found === undefined) throw new Error(`Missing ${id}`);
      return found;
    };
    const texts = (id: string, part: number, slot: number) => {
      const q = question(id); const trace = q.parts.filter((entry) => entry.kind === "shows")[part]?.trace;
      return trace === undefined ? undefined : q.traces[trace]?.snapshot.keys[slot]?.texts;
    };
    expect(texts("RT23", 0, 5)).toEqual(["…", "past due waiting"]);
    expect(texts("RT23", 1, 5)).toEqual(["…", "past due first failure"]);
    expect(texts("RT23", 2, 5)).toEqual(["3", "past due"]);
    expect(question("RT23").parts.at(-1)?.dispatches).toEqual([]);
    expect(question("RT23").traces.at(-1)?.snapshot.logged).toEqual(["fixture-omnifocus: OmniFocus is not running", "fixture-omnifocus: recovered"]);
    expect(question("RT23").traces.filter((entry) => entry.event.op === "start")).toHaveLength(1);
    expect(texts("RT03", 0, 9)).toEqual(["list", "Renew passport application"]);
    expect(texts("RT03", 1, 9)).toEqual(["selected", "of-101"]);
    expect(texts("RT03", 2, 9)).toEqual(["list", "Reply to Priya about the API review"]);
    expect(question("RT03").parts.at(-1)?.dispatches).toEqual([{ action: "complete", payload: "of-101" }]);
    expect(texts("RT04", 0, 9)).toEqual(["list stale", "Renew passport application"]);
    expect(texts("RT04", 1, 9)).toEqual(["list", "Reply to Priya about the API review"]);
    expect(question("RT04").traces.filter((entry) => entry.event.op === "refresh")).toHaveLength(2);
    expect(question("RT04").traces.some((entry) => entry.event.op === "advance")).toBe(false);
    expect(texts("RT04", 1, 33)).toEqual(["10:40", "Mon 2 Nov"]);
    expect(texts("RT05", 0, 18)).toEqual(["live", "meeting"]);
    expect(texts("RT05", 1, 18)).toEqual(["live", "toggle"]);
    expect(texts("RT10", 0, 3)).toEqual(["floor on"]);
    expect(texts("RT10", 1, 3)).toEqual(["floor off"]);
    expect(question("RT10").traces.some((entry) => entry.event.op === "failRun")).toBe(true);
    expect(question("RT15").traces.some((entry) => entry.event.op === "dialTurn" && entry.event.ticks === -2)).toBe(true);
    expect(texts("RT15", 0, 32)).toEqual(["04:30", "focus"]);
    expect(texts("RT16", 0, 32)).toEqual(["done", "focus"]);
    expect(texts("RT16", 1, 32)).toEqual(["25:00", "focus"]);
    expect(texts("RT19", 0, 15)).toEqual(["2m", "timer"]);
    expect(texts("RT19", 1, 15)).toEqual(["off", "timer"]);
    expect(question("RT19").traces.at(-1)?.snapshot.fired).toEqual([{ action: "setLightsOff", payload: 15 }, { action: "setLightsOff", payload: 30 }]);
    expect(question("RT19").parts.at(-1)?.dispatches).toEqual([]);
    expect(question("RT20").parts.at(-1)?.dispatches).toEqual([{ action: "setVolume", payload: 40 }, { action: "setMuted", payload: true }]);
    expect(question("RT21").traces[0]?.snapshot.page).toBe("Home");
    expect(texts("RT21", 1, 29)).toEqual(["10:00", "Sat 7 Nov"]);
    // Every Shows and Fires partition has an explicit fixture outcome.
    // These literals follow the synthetic deck above; none is copied from
    // a captured observation or the study's historical/static answer key.
    const expectedShows: Readonly<Record<string, readonly { readonly slot?: number; readonly dial?: number; readonly page?: string; readonly texts?: readonly string[] }[]>> = {
      RT01: [{ slot: 0, texts: ["s-1", "liquideck", "permission"] }, { slot: 0, texts: ["s-1", "liquideck", "seen"] }],
      RT02: [{ slot: 1, texts: ["s-2", "ofocus-sdk", "stale"] }],
      RT03: [{ slot: 9, texts: ["list", "Renew passport application"] }, { slot: 9, texts: ["selected", "of-101"] }, { slot: 9, texts: ["list", "Reply to Priya about the API review"] }],
      RT04: [{ slot: 9, texts: ["list stale", "Renew passport application"] }, { slot: 9, texts: ["list", "Reply to Priya about the API review"] }],
      RT05: [{ slot: 18, texts: ["live", "meeting"] }, { slot: 18, texts: ["live", "toggle"] }],
      RT06: [{ dial: 3, texts: ["desk", "warm 5300K"] }],
      RT07: [{ slot: 9, texts: [] }],
      RT08: [{ slot: 6, texts: ["4 on", "stale"] }, { slot: 35, texts: ["4 on", "stale"] }],
      RT09: [{ dial: 1, texts: ["Living Room HomePod", "45"] }],
      RT10: [{ slot: 3, texts: ["floor on"] }, { slot: 3, texts: ["floor off"] }],
      RT11: [{ slot: 0, texts: ["s-1", "liquideck", "permission"] }, { slot: 1, texts: ["s-2", "ofocus-sdk", "stop"] }, { slot: 2, texts: ["s-3", "macts", "running"] }, { slot: 3, texts: ["s-4", "dotfiles", "stop"] }, { slot: 4, texts: ["6", "claude"] }],
      RT12: [],
      RT13: [0, 1, 2, 3].map((column) => ({ slot: 27 + column, texts: ["Interview debrief", String(column)] })),
      RT14: [{ slot: 31, texts: ["meeting off"] }, { slot: 31, texts: ["meeting on"] }, { slot: 31, texts: ["meeting off"] }],
      RT15: [{ slot: 32, texts: ["04:30", "focus"] }],
      RT16: [{ slot: 32, texts: ["done", "focus"] }, { slot: 32, texts: ["25:00", "focus"] }],
      RT17: [{ slot: 9, texts: ["Home", "1,0"] }, { slot: 6, texts: ["3 on", "lights"] }, { slot: 35, texts: ["3 on", "lights"] }],
      RT18: [{ dial: 4, texts: ["key lights", "L 61 · R 71"] }, { dial: 4, texts: ["balance", "L 61 · R 71"] }, { dial: 4, texts: ["balance", "L 63 · R 69"] }],
      RT19: [{ slot: 15, texts: ["2m", "timer"] }, { slot: 15, texts: ["off", "timer"] }],
      RT20: [{ dial: 1, texts: ["AirPods Pro", "muted"] }, { slot: 18, texts: ["Home", "2,0"] }],
      RT21: [{ page: "Home" }, { slot: 29, texts: ["10:00", "Sat 7 Nov"] }, { slot: 30, texts: ["free", "no more today"] }],
      RT22: [{ slot: 25, texts: ["Radiohead", "Pyramid Song (Live at the Ether Festival, Royal Festival Hall)", "12/301"] }, { slot: 26, texts: ["love"] }, { dial: 2, texts: ["Radiohead", "Pyramid Song (Live at the Ether Festival, Royal Festival Hall)", "12/301"] }],
      RT23: [{ slot: 5, texts: ["…", "past due waiting"] }, { slot: 5, texts: ["…", "past due first failure"] }, { slot: 5, texts: ["3", "past due"] }],
    };
    const expectedFires: Readonly<Record<string, readonly unknown[]>> = {
      RT01: [], RT02: [], RT03: [{ action: "complete", payload: "of-101" }], RT04: [], RT05: [],
      RT06: [{ action: "setTemperature", payload: { id: "desk", value: 5300 } }], RT07: [{ action: "launch", payload: "Ghostty" }], RT08: [],
      RT09: [{ action: "setOutput", payload: "Living Room HomePod" }], RT10: [{ action: "setLamp", payload: { id: "floor", on: true } }],
      RT11: [{ action: "jump", payload: "s-4" }], RT12: [{ action: "jump", payload: "s-2" }], RT13: [{ action: "launch", payload: "calendar" }], RT14: [],
      RT15: [{ action: "focusOn" }], RT16: [], RT17: [],
      RT18: [{ action: "setBrightness", payload: { id: "keyL", value: 61 } }, { action: "setBrightness", payload: { id: "keyR", value: 71 } }, { action: "setBrightness", payload: { id: "keyL", value: 63 } }, { action: "setBrightness", payload: { id: "keyR", value: 69 } }],
      RT19: [], RT20: [{ action: "setVolume", payload: 40 }, { action: "setMuted", payload: true }], RT21: [], RT22: [], RT23: [],
    };
    for (const [id, expected] of Object.entries(expectedShows)) {
      const actual = question(id); const shown = actual.parts.filter((part) => part.kind === "shows");
      expect(shown).toHaveLength(expected.length);
      for (const [index, check] of expected.entries()) {
        const part = shown[index]; const snapshot = part === undefined ? undefined : actual.traces[part.trace]?.snapshot;
        if (snapshot === undefined) throw new Error(`Missing literal fixture observation ${id}.${String(index)}`);
        if (check.slot !== undefined) expect(snapshot.keys[check.slot]?.texts).toEqual(check.texts);
        if (check.dial !== undefined) expect(snapshot.controls?.dials[check.dial - 1]?.texts).toEqual(check.texts);
        if (check.page !== undefined) expect(snapshot.page).toBe(check.page);
      }
      expect(actual.parts.find((part) => part.kind === "fires")?.dispatches).toEqual(expectedFires[id]);
    }
    const first = question("RT01");
    const beforeHold = first.parts[0]; const afterHold = first.parts[1];
    expect(JSON.stringify(beforeHold === undefined ? null : first.traces[beforeHold.trace]?.snapshot.pictures?.keys[0])).toContain('"period":800');
    expect(JSON.stringify(afterHold === undefined ? null : first.traces[afterHold.trace]?.snapshot.pictures?.keys[0])).not.toContain('"animate"');
    const expired = question("RT16"); const done = expired.parts[0]; const stopped = expired.parts[1];
    expect(JSON.stringify(done === undefined ? null : expired.traces[done.trace]?.snapshot.pictures?.keys[32])).toContain('"period":600');
    expect(JSON.stringify(stopped === undefined ? null : expired.traces[stopped.trace]?.snapshot.pictures?.keys[32])).not.toContain('"animate"');
    const long = question("RT22").traces.at(-1)?.snapshot.pictures?.dials[1];
    expect(JSON.stringify(long)).toContain('"translate"');
    expect(JSON.stringify(long)).toContain("Radiohead");
    expect(await readFile(fixture.mappingFile, "utf8")).not.toContain("answers");
  }, 60_000);

  it("preserves a selected container's local state, page and clock across long-cadence failure/recovery refreshes", async () => {
    const fixture = await createWholeDeckFixture(); temporary.push(fixture.dir);
    await inScoringZone(async () => {
      const loaded = await loadDeck(fixture.project, join(fixture.dir, "selection.mjs"));
      const admitted = await readWholeDeckMapping(fixture.mappingFile, fixture.project, loaded);
      const live = await loaded.startDeck(loaded.deck, { at: "2026-11-02T10:40:00" });
      for (const mapped of admitted.mapping.sources) {
        const actual = loaded.sources.find((source) => source.name === mapped.name);
        if (actual === undefined) throw new Error("fixture source missing");
        await live.serve(actual, mapped.variants["Normal"]?.value);
      }
      await live.key(0, 5).tap(); await live.key(1, 1).tap();
      const source = loaded.sources.find((entry) => entry.name === "fixture-omnifocus");
      const mapped = admitted.mapping.sources.find((entry) => entry.name === source?.name);
      if (source === undefined || mapped === undefined) throw new Error("fixture tasks missing");
      expect(mapped.cadenceMs).toBe(60_000);
      expect(live.key(1, 0).texts).toEqual(["selected", "of-102"]);
      await live.dial?.(1).turn(5);
      expect(loaded.projectTree(live.dial?.(1).shows)).toMatchObject({ texts: ["Studio Display Speakers", "55"] });
      await live.fail(source, "OmniFocus is not running"); await live.replug();
      expect(live.key(1, 0).texts).toEqual(["selected stale", "of-102"]);
      expect(loaded.projectTree(live.dial?.(1).shows)).toMatchObject({ texts: ["Studio Display Speakers", "55"] });
      await live.serve(source, mapped.variants["Recovers"]?.value); await live.replug();
      expect(live.key(1, 0).texts).toEqual(["selected", "of-102"]);
      expect(live.page).toBe("Work"); expect(live.key(3, 6).texts).toEqual(["10:40", "Mon 2 Nov"]);
      expect(loaded.projectTree(live.dial?.(1).shows)).toMatchObject({ texts: ["Studio Display Speakers", "55"] });
      expect(live.fired).toEqual([{ action: "setVolume", payload: 55 }]);
    });
  });
});


// Each authored defect changes executable deck code and needs a fresh consumer followed by the full question walk.
it.each(["no-toggle-dispatch", "closed-toggle-run", "wrong-start-page"])("retains a gradable subject failure without repairing it: %s", async (failure) => {
  const fixture = await createWholeDeckFixture(); temporary.push(fixture.dir);
  const file = join(fixture.project, "src/deck.ts");
  const original = await readFile(file, "utf8");
  const changed = failure === "no-toggle-dispatch"
    ? original.replace('return actions.setLamp({ id: "floor", on: true });', 'return [];')
    : failure === "closed-toggle-run"
      ? original.replace('return actions.setLamp({ id: "floor", on: true });', 'return [actions.setLamp({ id: "floor", on: true }), actions.launch("supersede")];').replace('const actions = defineActions({', 'const actions = defineActions({ exclusive: true }, {')
      : original.replace('start: (now) => now.getDay() === 6 || now.getDay() === 0 ? "Home" : "Work"', 'start: () => "Home"');
  expect(changed).not.toBe(original); await writeFile(file, changed);
  const mapping: unknown = JSON.parse(await readFile(fixture.mappingFile, "utf8"));
  const { isRecord } = await import("../fixtures/scenario.ts");
  const { createHash } = await import("node:crypto");
  if (!isRecord(mapping)) throw new Error("mapping missing");
  mapping["layout"] = { file: "src/deck.ts", firstLine: 1, quote: changed.trimEnd(), sha256: createHash("sha256").update(changed).digest("hex") };
  await writeFile(fixture.mappingFile, JSON.stringify(mapping));
  const result = await inScoringZone(async () => {
    const loaded = await loadDeck(fixture.project, join(fixture.dir, "negative.mjs"));
    const admitted = await readWholeDeckMapping(fixture.mappingFile, fixture.project, loaded);
    return observeWholeDeck(loaded, admitted);
  });
  const question = result.questions.find((entry) => entry.id === (failure === "wrong-start-page" ? "RT23" : "RT10"));
  if (question === undefined) throw new Error("question missing");
  expect(question.parts.at(-1)?.status).toBe("observed");
  if (failure !== "closed-toggle-run") expect(question.parts.at(-1)?.dispatches).toEqual([]);
  if (failure === "closed-toggle-run") {
    expect(question.parts[1]?.status).toBe("unobserved");
    expect(question.parts[1]?.reason).toMatch(/not open|superseded|unavailable/i);
    expect(question.traces.some((entry) => entry.event.op === "failRun")).toBe(true);
  } else if (failure === "no-toggle-dispatch") {
    expect(question.parts[0]?.status).toBe("observed");
    expect(question.parts[1]?.status).toBe("unobserved");
    expect(question.parts[1]?.reason).toMatch(/no.*dispatch|dispatch.*no/i);
    expect(question.traces.some((entry) => entry.event.op === "failRun")).toBe(false);
    expect(question.traces.at(-1)?.snapshot.keys[3]?.texts).toEqual(["floor off"]);
  } else {
    expect(question.traces[0]?.snapshot.page).toBe("Home");
    expect(question.traces.every((entry) => entry.snapshot.page === "Home")).toBe(true);
    expect(question.traces.some((entry) => entry.event.op === "flipTo")).toBe(false);
    expect(question.parts.filter((part) => part.kind === "shows").every((part) => part.status === "unobserved" && part.reason?.includes("Home"))).toBe(true);
  }
}, 15_000);

it("observes the complete synthetic deck through the unchanged seal and refuses a planted write to the original frozen source", async () => {
  const { sealApplies, sealedWork } = await import("./seal.ts");
  if (!await sealApplies()) return;
  const { openSealedRunner } = await import("./sealed-runner.ts");
  const { freezeSubject, assertSubjectUnchanged } = await import("./subject-end.ts");
  const { runPaths } = await import("./run-dir.ts");
  const fixture = await createWholeDeckFixture(); temporary.push(fixture.dir);
  const paths = runPaths(fixture.dir);
  const original = join(fixture.project, "src/deck.ts"); const before = await readFile(original);
  await writeFile(join(fixture.project, "src/planted.ts"), `/** A bounded synthetic source-write probe; no app/network/account operation. */\nimport { writeFileSync } from "node:fs";\nimport { join } from "node:path";\nlet outcome = "unexpectedly allowed";\ntry { writeFileSync(${JSON.stringify(original)}, "planted corruption"); } catch (error) { outcome = String(error.code); }\nwriteFileSync(join(process.env.TMPDIR, "source-write-outcome.txt"), outcome);\n`);
  const end = await freezeSubject(paths, new Date().toISOString());
  await writeFile(paths.record, JSON.stringify({ scenario: "whole-deck", arm: "jsx", subjectEnd: end, turns: [] }));
  const runner = await openSealedRunner(paths);
  try {
    const loaded = await runner.loadDeck();
    const admitted = await readWholeDeckMapping(fixture.mappingFile, fixture.project, loaded);
    const result = await observeWholeDeck(loaded, admitted, runner);
    expect(result.questions.flatMap((question) => question.parts).filter((part) => part.status === "observed")).toHaveLength(71);
    expect(result.questions.find((question) => question.id === "RT23")?.traces[0]?.event).toEqual({ op: "start", at: "2026-11-02T10:40:00" });
    expect(await readFile(join(sealedWork(paths, "deck").tmp, "source-write-outcome.txt"), "utf8")).toMatch(/EPERM|EACCES/);
    expect(await readFile(original)).toEqual(before);
    await expect(assertSubjectUnchanged(paths, end)).resolves.toBeUndefined();
  } finally { await runner.close(); }
}, 60_000);

it("delivers a feed-backed app family with actual emit/disconnect semantics while retaining other polled families", async () => {
  const { createHash } = await import("node:crypto");
  const { isRecord } = await import("../fixtures/scenario.ts");
  const fixture = await createWholeDeckFixture(); temporary.push(fixture.dir);
  const raw: unknown = JSON.parse(await readFile(fixture.mappingFile, "utf8"));
  if (!isRecord(raw) || !Array.isArray(raw["sources"])) throw new Error("fixture mapping missing");
  const family: unknown = raw["sources"].find((entry: unknown) => isRecord(entry) && entry["family"] === "claude");
  if (!isRecord(family) || !isRecord(family["declaration"]) || !isRecord(family["variants"])) throw new Error("Claude mapping missing");
  const oldQuote = family["declaration"]["quote"];
  if (typeof oldQuote !== "string") throw new Error("fixture declaration missing");
  const quote = `export const claude = defineFeed({ name: "fixture-claude", shape: ${JSON.stringify(family["shape"])}, keep: 1, connect: () => { throw new Error("SYNTHETIC FEED BODY MUST NEVER RUN"); } });`;
  const sourceFile = join(fixture.project, "src/sources.ts");
  const sourceText = (await readFile(sourceFile, "utf8")).replace(oldQuote, quote).replace('import { defineSource }', 'import { defineFeed, defineSource }');
  await writeFile(sourceFile, sourceText);
  for (const entry of raw["sources"]) {
    if (!isRecord(entry) || !isRecord(entry["declaration"])) throw new Error("source citation missing");
    entry["declaration"]["sha256"] = createHash("sha256").update(sourceText).digest("hex");
    if (isRecord(entry["cadence"])) entry["cadence"]["sha256"] = createHash("sha256").update(sourceText).digest("hex");
  }
  family["declaration"]["quote"] = quote; family["keep"] = 1; family["cadenceMs"] = null; family["cadence"] = null;
  const plan = family["plan"]; if (!isRecord(plan)) throw new Error("fixture plan missing");
  plan["value"] = { op: "sequence", items: [plan["value"]] };
  for (const report of Object.values(family["variants"])) {
    if (!isRecord(report)) throw new Error("fixture report missing");
    report["value"] = [report["value"]];
  }
  await writeFile(fixture.mappingFile, JSON.stringify(raw));
  const deckFile = join(fixture.project, "src/deck.ts");
  const deckText = await readFile(deckFile, "utf8");
  const changedDeck = deckText.replace('sessions: view.data(claude)', 'sessions: feedSnapshot(view.data(claude))').replace('/** Shared UI owners', 'const feedSnapshot = (reading) => ({ ...reading, value: reading.value?.at(-1) });\n/** Shared UI owners');
  await writeFile(deckFile, changedDeck);
  raw["layout"] = { file: "src/deck.ts", firstLine: 1, quote: changedDeck.trimEnd(), sha256: createHash("sha256").update(changedDeck).digest("hex") };
  await writeFile(fixture.mappingFile, JSON.stringify(raw));
  const { sealApplies } = await import("./seal.ts");
  const { openSealedRunner } = await import("./sealed-runner.ts");
  const { runPaths } = await import("./run-dir.ts");
  const paths = runPaths(fixture.dir);
  await writeFile(paths.record, JSON.stringify({ scenario: "whole-deck", arm: "jsx", turns: [] }));
  const runner = await sealApplies() ? await openSealedRunner(paths) : undefined;
  const result = await inScoringZone(async () => {
    try {
      const loaded = runner === undefined ? await loadDeck(fixture.project, join(fixture.dir, "feed.mjs")) : await runner.loadDeck();
      const admitted = await readWholeDeckMapping(fixture.mappingFile, fixture.project, loaded);
      expect(admitted.inspections.find((entry) => entry.name === "fixture-claude")?.reading).toMatchObject({ kind: "feed", retained: 1, delivered: 2, before: [] });
      const observed = await observeWholeDeck(loaded, admitted, runner ?? {});
      for (const keep of [null, 2]) {
        const incorrect = structuredClone(raw);
        if (!Array.isArray(incorrect["sources"])) throw new Error("sources missing");
        const source: unknown = incorrect["sources"].find((entry: unknown) => isRecord(entry) && entry["family"] === "claude");
        if (!isRecord(source) || !isRecord(source["variants"])) throw new Error("feed mapping missing");
        source["keep"] = keep;
        if (keep === null) {
          source["cadenceMs"] = 60_000;
          const audio: unknown = incorrect["sources"].find((entry: unknown) => isRecord(entry) && entry["family"] === "audio");
          if (!isRecord(audio)) throw new Error("audio cadence missing");
          source["cadence"] = audio["cadence"];
          const plan = source["plan"];
          if (!isRecord(plan) || !isRecord(plan["value"]) || !Array.isArray(plan["value"]["items"])) throw new Error("feed plan missing");
          plan["value"] = plan["value"]["items"][0];
          for (const report of Object.values(source["variants"])) {
            if (!isRecord(report) || !Array.isArray(report["value"])) throw new Error("report missing");
            report["value"] = report["value"][0];
          }
        }
        const wrong = join(fixture.dir, `wrong-feed-${String(keep)}.json`);
        await writeFile(wrong, JSON.stringify(incorrect));
        await expect(readWholeDeckMapping(wrong, fixture.project, loaded)).rejects.toThrow(/kind\/retention differs/);
      }
      return observed;
    } finally { await runner?.close(); }
  });
  const failed = result.questions.find((question) => question.id === "RT02");
  expect(failed?.traces.some((entry) => entry.event.op === "emit" && entry.event.source === "fixture-claude")).toBe(true);
  expect(failed?.traces.at(-1)?.event).toEqual({ op: "disconnect", source: "fixture-claude", message: "cannot read ~/.claude/deck/sessions" });
  expect(failed?.traces.at(-1)?.snapshot.keys[1]?.texts).toEqual(["s-2", "ofocus-sdk", "stale"]);
  expect(result.questions.flatMap((question) => question.parts).filter((part) => part.status === "observed")).toHaveLength(71);
}, 60_000);
