/**
 * The due-work hold rule checked directly on the mounted deck, without the
 * reference model in `due-model.ts` and independent of it. Over seeded random
 * reminder schedules with random unrelated activity (touches, edits and slow
 * saves), each case is run with and without the activity, and the activity's
 * overlapping stretches are merged into hold windows. The rule says:
 *
 * - a hold that ends before the held piece's next-but-one moment decides
 *   exactly as with no hold: the same reminders, the same lines, the same
 *   starts;
 * - a longer hold runs no moment twice, and lets at most one moment beyond
 *   the held piece run late.
 *
 * A window's held piece is the first reminder whose work the hold moved,
 * including a continuation of a reminder that had already started.
 * Cases still open near the end of the clock are left out.
 *
 * @see ../../../../docs/research/due-work.md (§4 "A moment that elapses behind an open piece")
 */
import { describe, expect, it } from "vitest";
import { ITEMS, STEP, momentsOf, random, run, type Activity, type Item, type Outcome, type Schedule } from "./due-timeline.js";

/** How many random cases each repetition checks. */
const COUNT = 60;
/** The first seed; repetition `r` uses the seeds from `BASE + (r - 1) * COUNT`. */
const BASE = 71000;
/** A case whose activity or work is still open after this many milliseconds is left out, since the clock's end would cut it short. */
const CUTOFF = 5500;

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
  const continuation = next() < 0.4 ? { item: withItem(), kind: next() < 0.5 ? "chime" as const : "press" as const, takes: STEP * pick(2, 30) } : undefined;
  const slowSave = consume === "body" && next() < 0.3 ? { item: withItem(), takes: STEP * pick(2, 30) } : undefined;
  const kinds = ["touch", "edit", "save"] as const;
  // A deterministic quarter of seeds favours holds that span more moments.
  const activities = Array.from({ length: pick(1, 3) }, (): Activity => ({ kind: kinds[pick(0, 2)] ?? "touch", at: STEP * pick(6, 60), takes: STEP * pick(seed % 4 === 0 ? 30 : 2, 60) }))
    .sort((one, other) => one.at - other.at);
  return { schedule: { items, consume, remind, ...(continuation === undefined ? {} : { continuation }), ...(slowSave === undefined ? {} : { slowSave }) }, activities };
}

/** One stretch during which the source was held: from the first activity's start to the last overlapping activity's end. */
type Window = readonly [start: number, end: number];

/** Merge the activities' own stretches, as the variant ran them, into disjoint hold windows. */
function windowsOf(activities: readonly Activity[], variant: Outcome): Window[] {
  const merged: [number, number][] = [];
  for (const activity of activities) {
    const end = variant.activityEnded.get(activity) ?? activity.at + activity.takes;
    const last = merged.at(-1);
    if (last !== undefined && activity.at <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([activity.at, end]);
  }
  return merged;
}

/** The first item whose work the window moved, including a held continuation. */
function heldBy(moments: readonly (readonly [Item, number])[], base: Outcome, variant: Outcome, start: number): Item | undefined {
  return moments.find(([id]) => {
    const work = variant.work.get(id);
    const reference = base.work.get(id);
    return work !== undefined && work.ended > start && (work.began !== reference?.began || work.ended !== reference.ended);
  })?.[0];
}

/** What a case breaks, in words naming the seed and the case; `undefined` when the rule holds or the case is left out. */
async function broken(seed: number, test: Case): Promise<{ readonly short: boolean; readonly why: string } | undefined> {
  const { schedule, activities } = test;
  const base = await run(schedule, []);
  const variant = await run(schedule, activities);
  const ends = activities.map(activity => variant.activityEnded.get(activity) ?? activity.at + activity.takes);
  if (Math.max(...ends) > CUTOFF) return undefined;
  const moments = momentsOf(schedule);
  const windows = windowsOf(activities, variant);
  // Compare each window with the activities before it, so delay caused by
  // an earlier window is not attributed to this one.
  const judged = await Promise.all(windows.map(async ([start, end]) => {
    const before = await run(schedule, activities.filter(activity => activity.at < start));
    const through = await run(schedule, activities.filter(activity => activity.at <= end));
    const held = heldBy(moments, before, through, start);
    const work = held === undefined ? undefined : before.work.get(held);
    // A continuation can only be held once the preceding run settles, even
    // when the external operation was already open before that instant.
    const continuation = held !== undefined && schedule.continuation?.item === held ? schedule.continuation.takes : 0;
    const from = held !== undefined && work !== undefined && through.work.get(held)?.began === work.began && continuation > 0
      ? Math.max(start, work.ended - continuation) : start;
    return { start: from, end, through, held };
  }));
  const where = `seed ${String(seed)}: ${JSON.stringify(test)}`;
  const short = judged.every(({ end, held }) => {
    const index = moments.findIndex(([id]) => id === held);
    const afterNext = index < 0 ? undefined : moments[index + 2];
    return afterNext === undefined || end < afterNext[1];
  });
  if (short) {
    return JSON.stringify(base.decisions) === JSON.stringify(variant.decisions)
      ? { short, why: "" }
      : { short, why: `${where}\n  a hold ending before the next-but-one moment changed the decisions\n  without ${JSON.stringify(base.decisions)}\n  with    ${JSON.stringify(variant.decisions)}` };
  }
  const performed = variant.decisions.performed;
  if (new Set(performed).size !== performed.length) return { short, why: `${where}\n  a moment ran twice: ${JSON.stringify(performed)}` };
  for (const { start, end, held, through } of judged) {
    const late = moments.filter(([id, moment]) => moment > start && moment <= end && id !== held && (through.work.get(id)?.began ?? 0) > moment && through.work.has(id));
    if (late.length > 1) return { short, why: `${where}\n  window ${String(start)}-${String(end)} held ${String(held)} yet let ${JSON.stringify(late.map(([id]) => id))} run late\n  began ${JSON.stringify([...through.work])}` };
  }
  return { short, why: "" };
}

/** Reduce a counterexample while it still violates the rule. */
async function shrink(seed: number, initial: Case): Promise<Case> {
  let current = initial;
  for (let changed = true; changed;) {
    changed = false;
    const { schedule, activities } = current;
    const candidates: Case[] = activities.map((_, index) => ({ schedule, activities: activities.filter((__, other) => other !== index) })).filter(each => each.activities.length > 0);
    const { continuation, slowSave, ...rest } = schedule;
    if (continuation !== undefined) candidates.push({ schedule: { ...rest, ...(slowSave === undefined ? {} : { slowSave }) }, activities });
    if (slowSave !== undefined) candidates.push({ schedule: { ...rest, ...(continuation === undefined ? {} : { continuation }) }, activities });
    const ids = ITEMS.filter(id => schedule.items[id] !== undefined);
    const last = ids.at(-1);
    if (ids.length > 1 && last !== undefined && continuation?.item !== last && slowSave?.item !== last) {
      candidates.push({ schedule: { ...schedule, items: Object.fromEntries(Object.entries(schedule.items).filter(([id]) => id !== last)), remind: Object.fromEntries(Object.entries(schedule.remind).filter(([id]) => id !== last)) }, activities });
    }
    for (const id of ids) {
      const takes = schedule.remind[id];
      if (takes !== undefined && takes > 2 * STEP) candidates.push({ schedule: { ...schedule, remind: { ...schedule.remind, [id]: takes - STEP } }, activities });
    }
    for (const [index, activity] of activities.entries()) if (activity.takes > 2 * STEP) candidates.push({ schedule, activities: activities.map((each, other) => other === index ? { ...each, takes: each.takes - STEP } : each) });
    for (const candidate of candidates) {
      const result = await broken(seed, candidate);
      if (result !== undefined && result.why !== "") { current = candidate; changed = true; break; }
    }
  }
  return current;
}

/** Each repetition runs every case twice on a mounted deck, so it gets more than the default test time on a loaded machine. */
const TIMEOUT = 600_000;

describe.each(Array.from({ length: 20 }, (_, index) => index + 1))("the hold rule over random schedules, repetition %i", repetition => {
  it("decides as with no hold below the next-but-one moment, and runs at most one extra moment late above it", async () => {
    const failures: string[] = [];
    let shortCases = 0;
    let longCases = 0;
    for (let index = 0; index < COUNT; index += 1) {
      const seed = BASE + (repetition - 1) * COUNT + index;
      const test = generate(seed);
      const result = await broken(seed, test);
      if (result === undefined) continue;
      if (result.short) shortCases += 1; else longCases += 1;
      if (result.why !== "") failures.push((await broken(seed, await shrink(seed, test)))?.why ?? result.why);
    }
    expect(failures).toEqual([]);
    // Both sides of the rule are exercised in every repetition.
    expect(shortCases).toBeGreaterThan(COUNT * 0.2);
    expect(longCases).toBeGreaterThan(COUNT * 0.1);
  }, TIMEOUT);
});
