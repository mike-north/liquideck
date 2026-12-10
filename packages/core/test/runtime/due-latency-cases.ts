/**
 * Latency independence of due pieces: which moments run, which are skipped
 * and which run late depends only on the data, the input and the clock,
 * never on how long other work takes. Each schedule runs once with nothing
 * else happening, and again with unrelated activity on the same source (a
 * touch that expects a change of another field, an edit that writes another
 * field, and an edit whose save is slow): single activities at many offsets,
 * pairs of touches, and seeded random sequences of two or three. Every body
 * takes a fixed time from the moment it starts, so unrelated activity can
 * delay work but never shortens it. Each activity's hold is classed by the
 * piece it held. A variant whose holds each cover at most one moment must
 * decide exactly what its baseline decides. One with a longer hold is
 * catch-up: no moment runs twice, and of the moments that elapsed during a
 * hold, at most one beyond the held piece still runs.
 *
 * @see ../../../../docs/research/due-work.md (§4 "A moment that elapses behind an open piece")
 */
import { describe, expect, it } from "vitest";
import { STEP, momentsOf, random, run, type Activity, type Item, type Outcome, type Schedule } from "./due-timeline.js";

/**
 * A, B and C, where A's body resolves to a run in its group. On its own the
 * run starts at once; behind an unrelated edit it waits for admission.
 */
const PROBE: Schedule = { items: { a: 1000, b: 2000, c: 3000 }, consume: "expect", remind: { a: 500, b: 1500, c: 500 }, continuation: { item: "a", kind: "press", takes: 100 } };

/**
 * A, B and C a second apart, where A's body outlasts B's moment.
 *
 * @internal
 */
export const OUTLASTS: Schedule = { items: { a: 1000, b: 2000, c: 3000 }, consume: "expect", remind: { a: 1500, b: 200, c: 200 } };

/** Moments are kept to the eighth of a second, so every moment here is a multiple of 125 ms. */
const SCHEDULES: readonly (readonly [string, Schedule])[] = [
  ["the A/B/C probe", PROBE],
  // A outlasts B's moment, so B catches up; C elapses behind B and is skipped. The source then keeps describing C, so D is never reached.
  ["a piece that catches up", { items: { a: 1000, b: 2000, c: 3250, d: 4500 }, consume: "expect", remind: { a: 2000, b: 1000, c: 500, d: 500 } }],
  // B catches up and its own save outlasts C's moment; C is still future when B's run settles.
  ["a piece with a slow save", { items: { a: 1000, b: 2000, c: 3750 }, consume: "body", remind: { a: 2000, b: 500, c: 500 }, slowSave: { item: "b", takes: 1500 } }],
  // A declares a follow-on that outlasts B's moment; B catches up and C, elapsing behind it, is skipped.
  ["a piece with a continuation", { items: { a: 1000, b: 2000, c: 3250, d: 5000 }, consume: "expect", remind: { a: 600, b: 1000, d: 500 }, continuation: { item: "a", kind: "chime", takes: 900 } }],
  // A outlasts B's moment and B catches up, but C is still future when B settles; a hold on A that outlasts C holds it across both.
  ["a held piece that outlasts its next moment", OUTLASTS],
  // Four short reminders a second apart: each runs on time, so a long hold is the only way any of them runs late.
  ["four short reminders", { items: { a: 1000, b: 2000, c: 3000, d: 4000 }, consume: "expect", remind: { a: 200, b: 200, c: 200, d: 200 } }],
  // The same, where A declares a short follow-on: a hold on it lands after A ran on time.
  ["four short reminders, the first with a follow-on", { items: { a: 1000, b: 2000, c: 3000, d: 4000 }, consume: "expect", remind: { a: 200, b: 200, c: 200, d: 200 }, continuation: { item: "a", kind: "chime", takes: 200 } }],
];

/** Offsets that cross begins, run settlements, continuation admissions and saves of the schedules above. */
const OFFSETS: readonly number[] = [500, 900, 1050, 1200, 1300, 1400, 1450, 1550, 1700, 1900, 2050, 2600, 2950, 3050, 3400, 3900];
/** Short activity, and activity long enough to hold work across more than one moment. */
const DURATIONS: readonly number[] = [300, 500, 1100, 2300, 3500];
const ACTIVITIES: readonly Activity[] = (["touch", "edit", "save"] as const).flatMap(kind => OFFSETS.flatMap(at => DURATIONS.map(takes => ({ kind, at, takes }))));



/**
 * The item an added activity holds: the first, in the order of moments,
 * whose work began or ended at another time than in the run without that
 * activity, or that ran in only one of them. Nothing before it moved, so
 * that is where the hold landed.
 */
function heldItem(schedule: Schedule, reference: Outcome, variant: Outcome): Item | undefined {
  return momentsOf(schedule).map(([id]) => id).find(id => {
    const one = reference.work.get(id); const other = variant.work.get(id);
    return one?.began !== other?.began || one?.ended !== other?.ended;
  });
}

/**
 * Whether a hold on `held` covers more than one moment: the activity's own
 * work ended at or after the held piece's next-but-one moment.
 */
function holdsLong(schedule: Schedule, variant: Outcome, held: Item | undefined, activity: Activity): boolean {
  if (held === undefined) return false;
  const moments = momentsOf(schedule);
  const nextButOne = moments[moments.findIndex(([id]) => id === held) + 2]?.[1];
  return nextButOne !== undefined && (variant.activityEnded.get(activity) ?? activity.at + activity.takes) >= nextButOne;
}

/**
 * The moments a hold let run late: every one that elapsed while its activity
 * was open and that the variant still performed, other than the held piece
 * itself. One the baseline also ran late counts as well, since it ran late
 * here too. A moment the work merely reaches later, because a hold delayed
 * it, elapsed outside the hold and is not counted.
 */
function replayed(schedule: Schedule, variant: Outcome, hold: Hold): readonly Item[] {
  const ends = variant.activityEnded.get(hold.activity) ?? hold.activity.at + hold.activity.takes;
  return momentsOf(schedule).flatMap(([id, moment]) => id !== hold.held && moment > hold.activity.at && moment <= ends && variant.work.has(id) ? [id] : []);
}

/** An activity that held a piece, and whether it held it across more than one moment. */
interface Hold { readonly activity: Activity; readonly held: Item; readonly long: boolean }

/** One composition of activities judged hold by hold. */
interface Judged {
  readonly activities: readonly Activity[];
  readonly variant: Outcome;
  /** The holds its activities made, in order. */
  readonly holds: readonly Hold[];
  /** Whether any of the holds covered more than one moment. */
  readonly long: boolean;
}

const describeActivities = (activities: readonly Activity[]): string => activities.map(each => `${each.kind} at +${String(each.at)} ms for ${String(each.takes)} ms`).join(", then ");

/**
 * Run a composition and judge each of its holds against the run with only
 * the activities before it, so every hold is classed by the piece it held.
 * Runs of the same activities are shared through `runs`.
 */
async function judge(schedule: Schedule, runs: Map<string, Promise<Outcome>>, activities: readonly Activity[]): Promise<Judged> {
  const outcome = (prefix: readonly Activity[]): Promise<Outcome> => {
    const key = JSON.stringify(prefix);
    let found = runs.get(key);
    if (found === undefined) { found = run(schedule, prefix); runs.set(key, found); }
    return found;
  };
  let reference = await outcome([]);
  const holds: Hold[] = [];
  for (const [index, activity] of activities.entries()) {
    const variant = await outcome(activities.slice(0, index + 1));
    const held = heldItem(schedule, reference, variant);
    if (held !== undefined) holds.push({ activity, held, long: holdsLong(schedule, variant, held, activity) });
    reference = variant;
  }
  return { activities, variant: reference, holds, long: holds.some(hold => hold.long) };
}

/**
 * Pairs of activities: a first touch, then a second that opens shortly after
 * the first ends, while the work it released is still catching up.
 */
const PAIRS: readonly (readonly Activity[])[] = OFFSETS.flatMap(at => [300, 1100, 2000].flatMap(takes => [50, 150, 300].flatMap(gap => [600, 900].map(second => [
  { kind: "touch", at, takes },
  { kind: "touch", at: at + takes + gap, takes: second },
] as const))));

/** The seed of the random compositions, so that any failure can be run again. */
const SEED = 4270;
/** How many random compositions each schedule gets. */
const RANDOM_COUNT = 64;

/** Sequences of 2 or 3 short activities of any kind, at offsets on the clock's steps. */
const RANDOM: readonly (readonly Activity[])[] = (() => {
  const next = random(SEED);
  const pick = (from: number, to: number): number => from + Math.floor(next() * (to - from + 1));
  return Array.from({ length: RANDOM_COUNT }, () => Array.from({ length: pick(2, 3) }, (): Activity => ({
    kind: (["touch", "edit", "save"] as const)[pick(0, 2)] ?? "touch",
    at: STEP * pick(10, 90),
    takes: STEP * pick(2, 30),
  })).sort((one, other) => one.at - other.at));
})();

/** Every composition each schedule is run with: single activities, pairs and the random sequences. */
const COMPOSITIONS: readonly (readonly Activity[])[] = [...ACTIVITIES.map(each => [each]), ...PAIRS, ...RANDOM];

/**
 * Judge every composition once per schedule and repetition. A composition
 * whose holds each cover at most one moment must decide what the baseline
 * decides. One with a longer hold is catch-up: no moment runs twice, and
 * each hold makes at most one moment beyond the piece it held run late.
 */
async function judgeAll(schedule: Schedule): Promise<{ readonly baseline: Outcome; readonly judged: readonly Judged[] }> {
  const runs = new Map<string, Promise<Outcome>>();
  const baseline = await run(schedule, []);
  runs.set(JSON.stringify([]), Promise.resolve(baseline));
  const judged: Judged[] = [];
  for (const activities of COMPOSITIONS) judged.push(await judge(schedule, runs, activities));
  return { baseline, judged };
}

/** Each schedule runs every composition, a few thousand runs, so it gets more than the default test time on a loaded machine. */
const COMPOSITION_TIMEOUT = 60_000;

/**
 * Register a batch of latency comparisons. Each repetition has its own schedule results.
 *
 * @internal
 */
export function registerLatencyCases(repetitions: readonly number[]): void {
  describe.each(repetitions)("latency independence repetition %i", () => {
    const results = new Map<Schedule, ReturnType<typeof judgeAll>>();
    const resultsOf = (schedule: Schedule): ReturnType<typeof judgeAll> => {
      let found = results.get(schedule);
      if (found === undefined) { found = judgeAll(schedule); results.set(schedule, found); }
      return found;
    };

    // A hold of at most one moment decides exactly as no hold would, and so
    // does a sequence of such holds.
    it.each(SCHEDULES)("%s decides the same beside unrelated activity that holds it for at most one moment", async (_, schedule) => {
      const { baseline, judged } = await resultsOf(schedule);
      const short = judged.filter(each => !each.long);
      const differing = short.filter(each => JSON.stringify(each.variant.decisions) !== JSON.stringify(baseline.decisions)).map(each => `${describeActivities(each.activities)}: ${JSON.stringify(each.variant.decisions)}`);
      expect(short.filter(each => each.activities.length > 1).length).toBeGreaterThan(0);
      expect({ baseline: baseline.decisions, differing }).toEqual({ baseline: baseline.decisions, differing: [] });
    }, COMPOSITION_TIMEOUT);

    // A longer hold is catch-up: no moment runs twice, and of the moments that
    // elapsed during a hold, at most one beyond the piece it held still runs.
    it.each(SCHEDULES)("%s replays at most one moment per hold beside unrelated activity that holds it longer", async (_, schedule) => {
      const { judged } = await resultsOf(schedule);
      const long = judged.filter(each => each.long);
      const breaking = long.filter(each => {
        const performed = each.variant.decisions.performed;
        return new Set(performed).size !== performed.length || each.holds.some(hold => replayed(schedule, each.variant, hold).length > 1);
      }).map(each => `${describeActivities(each.activities)}: ${JSON.stringify(each.variant.decisions)}, replayed ${JSON.stringify(each.holds.map(hold => replayed(schedule, each.variant, hold)))}`);
      expect(long.length).toBeGreaterThan(0);
      expect(breaking).toEqual([]);
    }, COMPOSITION_TIMEOUT);
  });
}
