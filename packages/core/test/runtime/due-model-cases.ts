/**
 * The mounted deck against the reference model in `due-model.ts`, over
 * seeded random reminder schedules with random activity of every kind that
 * can hold due work: a touch or an edit of another field, an edit whose save
 * is slow, a press of the exclusive group a follow-on belongs to, a body that
 * resolves to a further run, a declared follow-on and a slow save of the
 * piece's own write. For each schedule both decide which reminders run, when
 * each begins and which are skipped, with the reason. A disagreement is
 * shrunk to a smallest schedule that still disagrees, and reported with its
 * seed.
 *
 * @see ../../../../docs/research/due-work.md (§4 "A moment that elapses behind an open piece")
 */
import { describe, expect, it } from "vitest";
import { decide, type ModelOutcome } from "./due-model.js";
import { later } from "./helpers.js";
import { ITEMS, STEP, notPerformed, random, run, type Activity, type Item, type Outcome, type Schedule } from "./due-timeline.js";

/** How many random schedules each repetition compares. */
const COUNT = 2500;
/** The first seed; repetition `r` uses the seeds from `BASE + r * COUNT`. */
const BASE = 4300;

/** One random case: a schedule and the activity beside it. */
interface Case { readonly schedule: Schedule; readonly activities: readonly Activity[] }

/** A random case from one seed. Moments fall on the eighth of a second, offsets and durations on the clock's steps. */
function generate(seed: number): Case {
  const next = random(seed);
  const pick = (from: number, to: number): number => from + Math.floor(next() * (to - from + 1));
  const ids = ITEMS.slice(0, pick(2, 4));
  const moments = new Set<number>();
  while (moments.size < ids.length) moments.add(125 * pick(4, 32));
  const sorted = [...moments].sort((one, other) => one - other);
  const items: Partial<Record<Item, number>> = {};
  const remind: Partial<Record<Item, number>> = {};
  for (const [index, id] of ids.entries()) { items[id] = sorted[index] ?? 0; remind[id] = STEP * pick(2, 40); }
  const consume = next() < 0.5 ? "expect" : "body";
  const withItem = (): Item => ids[pick(0, ids.length - 1)] ?? "a";
  const continuation = next() < 0.4 ? { item: withItem(), kind: next() < 0.5 ? "press" as const : "chime" as const, takes: STEP * pick(2, 30) } : undefined;
  const slowSave = consume === "body" && next() < 0.3 ? { item: withItem(), takes: STEP * pick(2, 30) } : undefined;
  const kinds = ["touch", "edit", "save", "ring"] as const;
  // A deterministic quarter of seeds favours holds that span more moments.
  const activities = Array.from({ length: pick(0, 3) }, (): Activity => ({ kind: kinds[pick(0, 3)] ?? "touch", at: STEP * pick(6, 90), takes: STEP * pick(seed % 4 === 0 ? 30 : 2, 60) }))
    .sort((one, other) => one.at - other.at);
  return { schedule: { items, consume, remind, ...(continuation === undefined ? {} : { continuation }), ...(slowSave === undefined ? {} : { slowSave }), ...(seed % 8 === 0 ? { consumeSkipped: true } : {}) }, activities };
}

/** What the deck or the model decided, in one comparable form. */
interface Compared { readonly performed: readonly unknown[]; readonly lines: readonly string[]; readonly began: Readonly<Record<string, number>> }

const ofDeck = (outcome: Outcome): Compared => ({
  performed: outcome.decisions.performed,
  lines: outcome.decisions.lines,
  began: Object.fromEntries([...outcome.work].map(([id, work]) => [id, work.began])),
});
const ofModel = (outcome: ModelOutcome): Compared => ({
  performed: outcome.performed,
  lines: outcome.skipped.map(each => each.why === "is still due"
    ? `reminders: what was due at ${later(each.at).toISOString()} is still due after its actions settled; not repeated in this mount`
    : notPerformed(each.at, each.why)),
  began: Object.fromEntries(outcome.began),
});

/**
 * Compare the deck with the outcome that admitted this schedule. Shrinking changes the
 * schedule, so each shrink candidate needs its own decision. Agreement and cases
 * outside the model both yield no counterexample.
 */
async function disagreement(test: Case, modelled = decide(test.schedule, test.activities)): Promise<{ readonly deck: Compared; readonly model: Compared } | undefined> {
  if (modelled === undefined) return undefined;
  const deck = ofDeck(await run(test.schedule, test.activities));
  const model = ofModel(modelled);
  return JSON.stringify(deck) === JSON.stringify(model) ? undefined : { deck, model };
}

/** Smaller cases than `test`: one activity, item, continuation or slow save fewer, or a shorter duration. */
function* smaller(test: Case): Generator<Case> {
  const { schedule, activities } = test;
  for (const index of activities.keys()) yield { schedule, activities: activities.filter((_, other) => other !== index) };
  const { continuation, slowSave, ...rest } = schedule;
  if (continuation !== undefined) yield { schedule: { ...rest, ...(slowSave === undefined ? {} : { slowSave }) }, activities };
  if (slowSave !== undefined) yield { schedule: { ...rest, ...(continuation === undefined ? {} : { continuation }) }, activities };
  const ids = ITEMS.filter(id => schedule.items[id] !== undefined);
  const last = ids.at(-1);
  if (ids.length > 1 && last !== undefined && continuation?.item !== last && slowSave?.item !== last) {
    const items: Partial<Record<Item, number>> = Object.fromEntries(Object.entries(schedule.items).filter(([id]) => id !== last));
    const remind: Partial<Record<Item, number>> = Object.fromEntries(Object.entries(schedule.remind).filter(([id]) => id !== last));
    yield { schedule: { ...schedule, items, remind }, activities };
  }
  for (const id of ids) {
    const takes = schedule.remind[id];
    if (takes !== undefined && takes > 2 * STEP) yield { schedule: { ...schedule, remind: { ...schedule.remind, [id]: takes - STEP } }, activities };
  }
  for (const [index, activity] of activities.entries()) {
    if (activity.takes > 2 * STEP) yield { schedule, activities: activities.map((each, other) => other === index ? { ...each, takes: each.takes - STEP } : each) };
  }
}

/** Shrink a disagreeing case while a smaller one still disagrees. */
async function shrink(test: Case): Promise<Case> {
  let current = test;
  for (let improved = true; improved;) {
    improved = false;
    for (const candidate of smaller(current)) {
      if (await disagreement(candidate) !== undefined) { current = candidate; improved = true; break; }
    }
  }
  return current;
}

/** Each repetition compares a few thousand runs, so it gets more than the default test time on a loaded machine. */
const TIMEOUT = 600_000;

/**
 * Register repetitions by their original numbers, which determine each seed range.
 *
 * @internal
 */
export function registerDueModelCases(repetitions: readonly number[]): void {
  describe.each(repetitions)("the deck against the reference model, repetition %i", repetition => {
    it("decides every random schedule as the model does", async () => {
      const reports: string[] = [];
      let compared = 0;
      for (let index = 0; index < COUNT && reports.length < 3; index += 1) {
        const seed = BASE + repetition * COUNT + index;
        const test = generate(seed);
        const modelled = decide(test.schedule, test.activities);
        if (modelled === undefined) continue;
        compared += 1;
        if (await disagreement(test, modelled) === undefined) continue;
        const smallest = await shrink(test);
        const found = await disagreement(smallest);
        reports.push(`seed ${String(seed)}: ${JSON.stringify(smallest)}\n  deck  ${JSON.stringify(found?.deck)}\n  model ${JSON.stringify(found?.model)}`);
      }
      expect(reports).toEqual([]);
      expect(compared).toBeGreaterThan(COUNT * 0.8);
    }, TIMEOUT);
  });
}
