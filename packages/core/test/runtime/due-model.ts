/**
 * A reference model of when a source's due pieces begin, run late or are
 * skipped, written from the rule in the due-work note and kept apart from the
 * runtime, so that a differential test can compare the two over random
 * schedules. This model re-derives the runtime's mechanism; the rule check
 * in `due-rule.test.ts` checks the rule itself.
 *
 * The model has two layers.
 *
 * - **Waits.** It steps the same clock as the harness in `due-timeline.ts`
 *   and keeps track of what can keep due work waiting: another operation's
 *   unsettled change of the source (a touch, an edit, an edit whose save is
 *   slow), a busy exclusive group, and saves, which go one at a time. These
 *   decide when work is ready and when it is admitted, nothing else.
 * - **Decisions.** When a piece has ended, its source's next moment is
 *   judged by the rule:
 *   - a piece **begins** at the later of its moment and the instant the work
 *     before it reached, on that work's own timeline, when its runs settled;
 *   - a piece's **own timeline** is the clock less every wait for admission
 *     since it began;
 *   - a **hold** runs from the clock at which work was ready to the clock at
 *     which it was admitted;
 *   - a next moment at or before the begin is skipped as already due when the
 *     work before it began;
 *   - one reached on the own timeline is caught up: it runs late at once,
 *     unless the piece was itself catching up, when it is skipped;
 *   - one that elapsed during a hold runs late, once per hold, whether the own
 *     timeline reached it or not; a further one from the same hold is skipped
 *     as behind a catching-up piece;
 *   - any other moment is future and runs when it comes.
 *
 *   A skipped moment stays in the data, so the source keeps describing it
 *   and nothing after it runs in the mount.
 *
 * The model has no opinion on a ring that would supersede an open chime,
 * or on work still open when the
 * harness stops the deck; it reports such schedules as outside it.
 *
 * @see ../../../../docs/research/due-work.md (§4 "A moment that elapses behind an open piece")
 */
import { END, ITEMS, STEP, type Activity, type Item, type Schedule } from "./due-timeline.js";

/** Why a moment was not performed, in the words of its log line. */
export type SkipReason = "it was already due when the work before it began" | "it elapsed while the work before it was catching up";

/** What the model decides for a schedule. */
export interface ModelOutcome {
  /** The reminders performed, in the order their runs began. */
  readonly performed: readonly Item[];
  /** Each moment not performed, in milliseconds after the mount, with its reason. */
  readonly skipped: readonly { readonly at: number; readonly why: SkipReason | "is still due" }[];
  /** The clock at which each performed reminder's run began. */
  readonly began: ReadonlyMap<Item, number>;
}

/** Something that changes data and is unfinished until its runs are closed and its saves have landed. */
interface Operation {
  open: number;
  saves: number;
}

/** A run that settles after a fixed time. */
interface Run {
  readonly start: number;
  readonly takes: number;
  readonly settle: () => void;
}

/** A due piece of the reminders source. */
interface Piece {
  readonly item: Item;
  readonly at: number;
  /** The instant it begins, on the timeline of the work before it. */
  readonly begins: number;
  /** The clock at which it could first be admitted. */
  readonly ready: number;
  readonly catchingUp: boolean;
  begun: boolean;
  /** Time since the begin spent waiting for admission. */
  waited: number;
  /** A continuation is ready and waits for admission, since this clock. */
  continuation: { readonly kind: "press" | "chime"; readonly since: number } | undefined;
  /** Where its own work reached when its runs last settled, on its own timeline. */
  reached: number | undefined;
  /** A body write waiting for another operation's change of the source to settle. */
  parked: boolean;
  readonly operation: Operation;
}

/** A wait for admission: work ready at `from` and admitted at `until`. */
interface Hold {
  readonly from: number;
  readonly until: number;
  used: boolean;
}

/**
 * Decide a schedule beside unrelated activity, or return `undefined` when a
 * press of the exclusive group would supersede a run still open in it.
 */
export function decide(schedule: Schedule, activities: readonly Activity[]): ModelOutcome | undefined {
  const present = new Map<Item, number>(ITEMS.flatMap(id => { const at = schedule.items[id]; return at === undefined ? [] : [[id, at] as const]; }));
  const attempted = new Set<number>();
  const holds: Hold[] = [];
  const performed: Item[] = [];
  const skipped: { at: number; why: SkipReason | "is still due" }[] = [];
  const began = new Map<Item, number>();
  const others: Operation[] = [];
  const runs: Run[] = [];
  /** The exclusive group of the follow-on: how many presses of it are open, and whether a follow-on run is. */
  const group = { presses: 0, chime: false };
  let outside = false;
  let clock = 0;
  let piece: Piece | undefined;
  let described = false;

  // Saves go one at a time. One asked for while another is in flight waits
  // and saves everything written meanwhile when it goes.
  let slow: { readonly until: number; readonly operations: Operation[] } | undefined;
  let queued: Operation[] = [];
  let slowNext: number | undefined;
  const keep = (operations: Operation[]): void => {
    if (slowNext !== undefined) { slow = { until: clock + slowNext, operations }; slowNext = undefined; return; }
    for (const operation of operations) operation.saves -= 1;
  };
  const save = (operation: Operation): void => {
    operation.saves += 1;
    if (slow === undefined) keep([operation]); else queued.push(operation);
  };
  const saving = (): boolean => slow !== undefined;
  const landSlow = (): void => {
    if (slow === undefined || clock < slow.until) return;
    for (const operation of slow.operations) operation.saves -= 1;
    slow = undefined;
    const next = queued; queued = [];
    if (next.length > 0) keep(next);
  };

  const unfinished = (operation: Operation): boolean => operation.open > 0 || operation.saves > 0;
  const external = (): boolean => others.some(unfinished);
  const earliest = (): readonly [Item, number] | undefined => [...present].sort((one, other) => one[1] - other[1])[0];
  const start = (takes: number, settle: () => void): void => { runs.push({ start: clock, takes, settle }); };

  const consume = (item: Item, operation: Operation): void => { present.delete(item); save(operation); };

  /** Begin a piece's body, admitted now. */
  const admit = (current: Piece): void => {
    if (clock > current.ready) holds.push({ from: current.ready, until: clock, used: false });
    current.waited = clock - current.begins;
    current.begun = true;
    attempted.add(current.at);
    performed.push(current.item);
    began.set(current.item, clock);
    const { operation, item } = current;
    if (schedule.consume === "expect") consume(item, operation);
    operation.open += 1;
    if (schedule.consume === "body") {
      if (schedule.slowSave?.item === item) slowNext = schedule.slowSave.takes;
      if (external()) current.parked = true; else consume(item, operation);
    }
    start(schedule.remind[item] ?? 500, () => {
      operation.open -= 1;
      const continuation = schedule.continuation;
      if (continuation?.item === item) current.continuation = { kind: continuation.kind, since: clock };
    });
  };

  /** Admit a piece's continuation now. */
  const admitContinuation = (current: Piece, kind: "press" | "chime"): void => {
    current.continuation = undefined;
    if (current.reached !== undefined) {
      if (clock > current.reached + current.waited) holds.push({ from: current.reached + current.waited, until: clock, used: false });
      current.waited = clock - current.reached;
      current.reached = undefined;
    }
    current.operation.open += 1;
    if (kind === "chime") group.chime = true;
    start(schedule.continuation?.takes ?? 100, () => { current.operation.open -= 1; if (kind === "chime") group.chime = false; });
  };

  const newPiece = (item: Item, at: number, catchingUp: boolean, before: { readonly own: number; readonly clock: number } | undefined): Piece => ({
    item, at, begins: Math.max(at, before?.own ?? clock), ready: Math.max(at, before?.clock ?? clock), catchingUp,
    begun: false, waited: 0, continuation: undefined, reached: undefined, parked: false, operation: { open: 0, saves: 0 },
  });

  /** Judge the next moment once the piece before it has ended. */
  const judge = (): void => {
    const next = earliest();
    const ended = piece;
    if (ended === undefined) {
      if (described) return;
      described = true;
      if (next !== undefined) piece = newPiece(next[0], next[1], false, undefined);
      return;
    }
    piece = undefined;
    if (next === undefined) return;
    const [item, at] = next;
    if (attempted.has(at)) return;
    const own = ended.reached ?? clock;
    const before = { own, clock: own + ended.waited };
    if (at === ended.at) { attempted.add(at); skipped.push({ at, why: "is still due" }); return; }
    const live = holds.filter(hold => hold.until >= at);
    holds.length = 0; holds.push(...live);
    const hold = holds.find(each => each.from < at && at <= each.until);
    const reached = at <= own;
    let catchingUp = false;
    if (at <= ended.begins) { attempted.add(at); skipped.push({ at, why: "it was already due when the work before it began" }); if (schedule.consumeSkipped === true) { present.delete(item); described = false; } return; }
    if (reached || hold !== undefined) {
      if (hold?.used === true || (reached && ended.catchingUp)) { attempted.add(at); skipped.push({ at, why: "it elapsed while the work before it was catching up" }); if (schedule.consumeSkipped === true) { present.delete(item); described = false; } return; }
      catchingUp = reached;
      if (hold !== undefined) hold.used = true;
    }
    piece = newPiece(item, at, catchingUp, before);
  };

  /** One look at due work: record a settlement, judge an ended piece, apply a parked write, then admit what is ready. */
  const look = (): void => {
    const current = piece;
    if (current?.begun === true && current.reached === undefined && current.operation.open === 0) current.reached = clock - current.waited;
    if (!external()) {
      const ended = current !== undefined && current.begun && current.continuation === undefined && !current.parked && !unfinished(current.operation);
      if (current === undefined || ended) judge();
    }
    if (current?.parked === true && !external()) { current.parked = false; consume(current.item, current.operation); }
    const now = piece;
    if (now === undefined || external()) return;
    if (!now.begun && now.at <= clock) admit(now);
    else if (now.continuation !== undefined && (now.continuation.kind === "press" || group.presses === 0)) admitContinuation(now, now.continuation.kind);
  };
  /** Look again until nothing changes: the deck looks whenever what due work waits on settles. */
  const settleLooks = (): void => {
    for (let turn = 0; turn < 20; turn += 1) {
      const before = JSON.stringify([piece, performed.length, skipped.length, holds, [...present]]);
      look();
      if (JSON.stringify([piece, performed.length, skipped.length, holds, [...present]]) === before) return;
    }
  };

  settleLooks();
  for (clock = 0; clock <= END; clock += STEP) {
    settleLooks();
    for (const activity of activities.filter(each => each.at === clock)) {
      if (activity.kind === "ring") {
        if (group.chime) outside = true;
        group.presses += 1;
        // Supersession aborts the earlier ring, but its execution still
        // occupies the group until the world reports it settled.
        start(activity.takes, () => { group.presses -= 1; });
        continue;
      }
      const operation: Operation = { open: 1, saves: 0 };
      others.push(operation);
      if (activity.kind === "save") slowNext = activity.takes;
      save(operation);
      start(activity.kind === "save" ? 100 : activity.takes, () => { operation.open -= 1; });
    }
    landSlow();
    settleLooks();
    for (const each of [...runs]) {
      if (clock < each.start + each.takes) continue;
      runs.splice(runs.indexOf(each), 1);
      each.settle();
      settleLooks();
    }
  }
  const open = runs.length > 0 || (piece !== undefined && (piece.begun || piece.at <= END)) || saving();
  return outside || open ? undefined : { performed, skipped, began };
}
