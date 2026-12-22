/**
 * A mounted reminders deck driven on a controlled clock, for tests of when
 * due pieces begin, run late or are skipped. A schedule names each
 * reminder's moment and how long its body takes; unrelated activity on the
 * same source, or on a follow-on's exclusive group, opens at given offsets.
 * Every body takes a fixed time from the moment it starts, so activity can
 * delay work but never shortens it.
 */
import { action, defineActions, defineDeck, defineKeptSource, mountDeck, page, STREAM_DECK_PLUS_XL, type DataOf, type Do, type DueWork, type KeptSource, type World } from "../../src/index.js";
import { MONDAY, later, recordingWorld, type RecordedRun } from "./helpers.js";

/** Deliver deferred outcomes using microtasks only; the mounted clock owns all timing. */
async function deliver(): Promise<void> { for (let turn = 0; turn < 40; turn += 1) await Promise.resolve(); }

/** The clock advances in steps this long, in milliseconds. */
export const STEP = 50;
/** Every schedule has finished well before this, in milliseconds after `MONDAY`. */
export const END = 9000;

/** A reminder of the schedule, named by its field. */
export type Item = "a" | "b" | "c" | "d";
export const ITEMS: readonly Item[] = ["a", "b", "c", "d"];
const REMINDERS = { "a?": "date", "b?": "date", "c?": "date", "d?": "date", note: "integer" } as const;
type Reminders = DataOf<typeof REMINDERS>;
const without = (data: Reminders, id: Item): Reminders => ({ ...data, ...{ [id]: undefined } });
const present = (data: Reminders): readonly (readonly [Item, Date])[] => ITEMS.flatMap(id => { const moment = data[id]; return moment === undefined ? [] : [[id, moment] as const]; }).sort((one, other) => one[1].getTime() - other[1].getTime());

/** One reminder schedule: the items' moments in milliseconds, how they are consumed and how long each body takes. */
export interface Schedule {
  readonly items: Partial<Record<Item, number>>;
  /** `expect` consumes an item when its run is admitted; `body` writes it away when its run starts. */
  readonly consume: "expect" | "body";
  /** How long each item's `remind` body takes. */
  readonly remind: Partial<Record<Item, number>>;
  /** What an item's body returns: `press` resolves to a run in the same group, `chime` declares a follow-on. */
  readonly continuation?: { readonly item: Item; readonly kind: "press" | "chime"; readonly takes: number };
  /** An item whose own save takes this long. */
  readonly slowSave?: { readonly item: Item; readonly takes: number };
  /** Replug the mounted deck at this offset while retaining its memory. */
  readonly replugAt?: number;
  /** Model an external consumer removing each skipped reminder. */
  readonly consumeSkipped?: boolean;
}

/** Unrelated activity on the reminders source, opened at `at` for `takes` milliseconds. */
export interface Activity {
  /**
   * `touch` expects a change of `note`; `edit` writes `note` from its body;
   * `save` is an edit whose save is the slow part; `ring` is a press of the
   * exclusive group a `chime` follow-on belongs to, and touches no data.
   */
  readonly kind: "touch" | "edit" | "save" | "ring";
  readonly at: number;
  readonly takes: number;
}

/** What a run decided: the reminders performed in order, and every line saying a moment was not performed or not repeated. */
export interface Decisions { readonly performed: readonly unknown[]; readonly lines: readonly string[] }

/** One run of a schedule: its decisions, and when each item's work began and ended, its follow-on included. */
export interface Outcome {
  readonly decisions: Decisions;
  readonly work: ReadonlyMap<Item, { readonly began: number; ended: number }>;
  /** When each activity's own work ended: its run, or its save if that is slower. */
  readonly activityEnded: ReadonlyMap<Activity, number>;
}

/** Run one schedule to the end with the given unrelated activities, each opened at its own offset. */
export async function run(schedule: Schedule, activities: readonly Activity[]): Promise<Outcome> {
  const at = (id: Item): Date | undefined => { const moment = schedule.items[id]; return moment === undefined ? undefined : later(moment); };
  const initial: Reminders = { a: at("a"), b: at("b"), c: at("c"), d: at("d"), note: 0 };
  const source: KeptSource<Reminders> = defineKeptSource({ name: "reminders", shape: REMINDERS, initial,
    due: (data): DueWork | undefined => {
      const first = present(data)[0];
      if (first === undefined) return undefined;
      return { at: first[1], perform: () => {
        const effect = remind(first[0]);
        return schedule.continuation?.item === first[0] && schedule.continuation.kind === "chime" ? effect.whenWorked(chime()) : effect;
      } };
    } });
  const { remind, press } = defineActions({
    remind: action<Item>(() => undefined, schedule.consume === "expect" ? { expect: id => source.patch(data => without(data, id)) } : {}),
    press: action(() => undefined),
  });
  const { chime, ring } = defineActions({ exclusive: true }, { chime: action(() => undefined), ring: action(() => undefined) });
  const { touch, edit } = defineActions({ touch: action(() => undefined, { expect: () => source.patch(data => ({ ...data, note: data.note + 1 })) }), edit: action(() => undefined) });
  const { clearSkipped } = defineActions({ clearSkipped: action<Item>(() => undefined) });
  const recording = recordingWorld();
  let clock = 0;
  const releases: { readonly at: number; readonly release: () => void; readonly activity: Activity | undefined }[] = [];
  let holdNext: { readonly takes: number; readonly activity: Activity | undefined } | undefined;
  const world: World = { ...recording.world, keep: (kept, data) => {
    const held = holdNext; holdNext = undefined;
    if (held === undefined) return recording.world.keep(kept, data);
    return new Promise<void>(resolve => { releases.push({ at: clock + held.takes, release: resolve, activity: held.activity }); }).then(() => recording.world.keep(kept, data));
  } };
  const activityEnded = new Map<Activity, number>();
  const logs: string[] = [];
  const running = mountDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, dueSources: [source], pages: [page("home", [])] }), {  at: MONDAY, world, log: line => { logs.push(line); } });
  const started = new Map<RecordedRun, number>();
  const settled = new Set<RecordedRun>();
  // Activities' runs start in the order they were performed.
  const performed: Activity[] = [];
  const activityOf = new Map<RecordedRun, Activity>();
  const takes = (each: RecordedRun): number => {
    const name = each.request.action;
    if (name === "remind") return schedule.remind[each.request.payload as Item] ?? 500;
    if (name === "press" || name === "chime") return schedule.continuation?.takes ?? 100;
    const activity = activityOf.get(each);
    return activity?.kind === "save" ? 100 : activity?.takes ?? 0;
  };
  const work = new Map<Item, { readonly began: number; ended: number }>();
  const consumedSkips = new Set<string>();
  let current: Item | undefined;
  // A body starts the moment its run is dispatched, and makes its write then.
  const observe = async (): Promise<void> => {
    for (let found = true; found;) {
      found = false;
      for (const each of recording.runs) {
        if (started.has(each)) continue;
        found = true;
        started.set(each, clock);
        const name = each.request.action;
        const item = each.request.payload as Item;
        if (name === "remind") { work.set(item, { began: clock, ended: clock }); current = item; }
        const activity = name === "touch" || name === "edit" || name === "ring" ? performed.shift() : undefined;
        if (activity !== undefined) activityOf.set(each, activity);
        if (name === "edit") {
          if (activity?.kind === "save") holdNext = { takes: activity.takes, activity };
          void each.request.context.write(source, data => ({ ...data, note: data.note + 1 }));
        }
        if (name === "remind" && schedule.consume === "body") {
          if (schedule.slowSave?.item === item) holdNext = { takes: schedule.slowSave.takes, activity: undefined };
          void each.request.context.write(source, data => without(data, item));
        }
        if (name === "clearSkipped") { void each.request.context.write(source, data => without(data, item)); settled.add(each); each.work(); }
        await deliver();
      }
      if (schedule.consumeSkipped === true) for (const line of logs) {
        if (!line.includes("was not performed") || consumedSkips.has(line)) continue;
        const item = momentsOf(schedule).find(([, moment]) => line.includes(later(moment).toISOString()))?.[0];
        if (item !== undefined) { consumedSkips.add(line); running.perform(clearSkipped(item)); found = true; }
      }
    }
  };
  await deliver(); await observe();
  for (clock = 0; clock <= END; clock += STEP) {
    running.advanceTo(later(clock)); await deliver(); await observe();
    if (schedule.replugAt === clock) { running.replugged(); await deliver(); await observe(); }
    for (const activity of activities.filter(each => each.at === clock)) {
      performed.push(activity);
      running.perform(activity.kind === "touch" ? touch() : activity.kind === "ring" ? ring() : edit()); await deliver(); await observe();
    }
    for (const due of releases.filter(each => each.at <= clock)) {
      releases.splice(releases.indexOf(due), 1); due.release();
      if (due.activity !== undefined) activityEnded.set(due.activity, Math.max(activityEnded.get(due.activity) ?? clock, clock));
    }
    await deliver(); await observe();
    for (const [each, at] of [...started]) {
      if (settled.has(each) || clock < at + takes(each)) continue;
      settled.add(each);
      const item = each.request.payload as Item;
      const name = each.request.action;
      const owner = name === "remind" ? work.get(item) : name === "press" || name === "chime" ? current === undefined ? undefined : work.get(current) : undefined;
      if (owner !== undefined) owner.ended = clock;
      const activity = activityOf.get(each);
      if (activity !== undefined) activityEnded.set(activity, Math.max(activityEnded.get(activity) ?? clock, clock));
      const resolved: Do | undefined = each.request.action === "remind" && schedule.continuation?.item === item && schedule.continuation.kind === "press" ? press() : undefined;
      each.work(resolved); await deliver(); await observe();
    }
  }
  running.stop();
  return {
    decisions: {
      performed: recording.runs.filter(each => each.request.action === "remind").map(each => each.request.payload),
      lines: logs.filter(line => line.includes("was not performed") || line.includes("not repeated")),
    },
    work,
    activityEnded,
  };
}

/** The schedule's items in the order of their moments. */
export const momentsOf = (schedule: Schedule): readonly (readonly [Item, number])[] => ITEMS.flatMap(id => { const moment = schedule.items[id]; return moment === undefined ? [] : [[id, moment] as const]; }).sort((one, other) => one[1] - other[1]);

/** The line saying the moment `moment` milliseconds after `MONDAY` was not performed, and why. */
export const notPerformed = (moment: number, why: string): string => `reminders: what was due at ${later(moment).toISOString()} was not performed: ${why}`;

/** A small deterministic generator (mulberry32) of numbers in [0, 1). */
export function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}
