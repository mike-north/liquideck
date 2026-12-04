/**
 * Actions: what changes the world. An action is named by its key in a
 * group, and calling it with its payload makes a `Do`, which runs nothing:
 * a press returns it and the runtime performs it. That `Do` can carry a
 * follow-on (`whenWorked`): effects the runtime performs once the run has
 * worked, so a press can wait on a run without the source knowing the press.
 *
 * A group declares once what its actions share: the secrets their runs are
 * given, and whether a run of one aborts the group's run before it
 * (`exclusive`), as a timer that is paused, reset or started again must.
 *
 * The runtime reaches an action's run, expected change and group through
 * {@link doTarget}, and a `Do`'s follow-on through {@link doFollowOn},
 * neither of which is part of the authoring API.
 */
import { declareSecretNames } from "./secret-names.js";
import type { ActionDo, Do, Effects, ExpectedChange, KeptSource } from "./types.js";

/**
 * What an action's `run` is given.
 *
 * @typeParam Secret - The names of the secrets the group declares.
 *
 * @public
 */
export interface RunContext<Secret extends string> {
  /** The value of every secret the group declares, by name. */
  readonly secrets: Readonly<Record<Secret, string>>;
  /** The deck clock when the run started, on the beat. */
  readonly now: Date;
  /** Aborted when the run is superseded in an exclusive group, its due piece is cancelled, or the deck stops. */
  readonly signal: AbortSignal;
  /**
   * Wait on the deck clock, snapped to the beat unless `exact`; rejects
   * when `signal` aborts. A test's `advance` moves it. A property, not a
   * method, so a run can take it apart from the context: `(_, { after })`.
   */
  readonly after: (ms: number, options?: { readonly exact?: boolean }) => Promise<void>;
  /**
   * What a kept source holds now, including changes presses have already
   * written (this run's own included). Waits for the kept data to load.
   * When it could not be read, the deck reads it once more first, and
   * rejects if that read fails too. Rejects with a TypeError for a source
   * that is not a kept source, and with an Error for a kept source whose name
   * another source or feed of the deck already has, on every read or write of
   * it. A property, like `after`.
   *
   * A due run's aborted read releases its waiter without ending the shared load.
   *
   * @example
   * ```ts
   * unmute: action(async (_: undefined, { read }) => {
   *   await setInputLevel((await read(micLevel)).level ?? 75);
   * }),
   * ```
   */
  readonly read: <Data>(source: KeptSource<Data>) => Promise<Data>;
  /**
   * Change a kept source from inside the run: `change` is applied to what
   * is kept at that moment, and the result is held and saved. Resolves
   * once the save has settled; a failed save leaves the value held and
   * the kept source stale, and does not reject. Every record in kept data,
   * including nested records and list items, must be ordinary or have a
   * null prototype with enumerable string data fields. Lists are dense,
   * Dates use the built-in prototype without attached fields, and numeric
   * zero is held as positive zero. Class instances, accessors and symbol
   * keys are outside the plain-data rule (see `KeptSource.patch`). Writing the kept source
   * ends the take-back of this run's own expected change to it. A
   * property, like `after`.
   *
   * Ordinary runs' writes keep input order with presses and with each other. A write made
   * while a press that came before it still waits, either a press of this
   * run's exclusive group or one that changes the same kept source, or while
   * an earlier write to the same kept source is still held, waits as well:
   * unless it is dropped (below), it lands after that press or write, and
   * before any later press of the run's exclusive group or that changes the
   * same kept source.
   *
   * A write is dropped, so that it never lands over a newer press or after
   * the deck stopped: nothing is applied or saved. That happens when
   * `signal` has aborted, because the run was superseded in its exclusive
   * group or the deck stopped; when the run has worked or failed before the
   * write is applied: one made after that, or one still waiting for its kept
   * source to load when the run settles; and when a press of the run's
   * exclusive group arrived before the write, waits, and is then performed.
   * A held write that is not dropped lands as made, even if its run has
   * worked or failed meanwhile. A dropped write
   * rejects with the abort's reason when `signal` has aborted, and
   * otherwise with an Error saying that the deck stopped, that the run has
   * ended, or that it was superseded.
   *
   * A write also rejects, writing nothing, when `change` throws or its
   * result is outside the shape, when the kept source could not be read,
   * and, with a TypeError, for a source that is not a kept source, and,
   * with an Error, for a kept source whose name another source or feed of
   * the deck already has, on every read or write of it.
   *
   * The deck logs each rejected write once:
   * `<kept source>: a write from the run of <action> was dropped: <why>`
   * or `<kept source>: a write from the run of <action> failed: <why>`.
   * Code that awaits the write sees the rejection, and must catch it where
   * nothing else would, as in a timer's callback. A write nothing awaits,
   * such as one the run fires and forgets or one from a callback it left
   * behind, is never reported as an unhandled rejection, so it cannot end
   * the deck.
   *
   * A due action body may write its own source, ordinary kept sources and
   * other sources listed in `dueSources`. A write of another listed source is
   * an external change of that source's obligation, compared once the
   * writing piece's whole operation settles: its runs and their writes, not a
   * follow-on still waiting to be admitted. A due write of any listed source
   * that another due piece's unfinished operation is changing is refused at
   * once, before `change` runs, and cancels the writer's remaining work: it
   * would otherwise wait on that piece. This deliberately refuses some writes
   * that could never be part of a cycle of waits. To wait instead, declare
   * the change of that source as the action's expected change: the set is
   * then not admitted while another operation is changing the source. That
   * moves the refusal rather than removing it: if the declaring set is
   * admitted first, it holds the source, and the other piece's later write of
   * it is refused instead. On ordinary kept data,
   * another piece's work never holds, refuses or overtakes a due write.
   * Due writes wait for loading, ordinary precedence and unfinished
   * ordinary changes of that source, without reserving a place in input
   * order or blocking a press or ordinary write. A newer ordinary write to
   * the source can overtake a waiting request: it rejects, aborts the piece
   * and cancels its remaining work. The ordinary change is validated against
   * the fields that cancellation would restore, then applies after take-back;
   * a refused ordinary change leaves the due piece intact. An older held
   * ordinary write cannot overtake a request called after it.
   * Ready requests keep call order within a piece; across pieces, scheduled moment then `dueSources` order decides.
   * Physical saves remain serial, including saves begun by due work.
   *
   * Detach rejects every parked due request. An active, already-dispatched
   * body may still make a write during retirement grace before release or
   * final stop, only if it can apply without waiting. During that grace it
   * cannot begin during event handling or an already-running due check;
   * it rejects with `it would wait after this build detached` because it
   * would need another admission turn. Unavailable data is refused before
   * starting or retrying a kept read. A request still
   * unapplied when its body settles or aborts rejects and cannot apply later.
   * Each refusal logs
   * `<due source>: what was due at <at>: <action>: its write of <kept source> was refused: <why>`;
   * a cross-piece refusal's reason is
   * `what <other due source> had due at <other at> is changing <kept source>`.
   * As with ordinary writes,
   * fulfillment means the covering save settled; a failed save leaves the
   * source stale and logs a storage warning rather than rejecting. Only a
   * saved acknowledgement can prevent replay from the next loaded record.
   * Late requests after final stop reject silently; they add no due outcomes
   * to the deck's final report.
   * Each waiting request separately logs
   * `<due source>: what was due at <at>: <action>: its write of <kept source> is waiting: <why>`,
   * naming its actual loading, ordinary press/write or operation blocker.
   *
   * @example
   * ```ts
   * // after each tick of the follow-the-sun loop that reached a light
   * await write(sun, () => ({ on: true, tickedAt: at }));
   * ```
   */
  readonly write: <Data>(source: KeptSource<Data>, change: (data: Data) => Data) => Promise<void>;
}

/**
 * An action's run: change the world. What it resolves to is performed
 * next, in order, once the run has worked: the way to chain an action of
 * another group. A follow-on the press gave the action's `Do`
 * (`ActionDo.whenWorked`) is performed after it, admitted on its own.
 *
 * @public
 */
// `void` is the contract's word for a run that resolves to nothing to perform next.
// eslint-disable-next-line @typescript-eslint/no-invalid-void-type
export type Run<Payload, Secret extends string> = (payload: Payload, context: RunContext<Secret>) => Promise<Effects | void> | Effects | void;

/**
 * One action of a group, made by {@link action}. Its name is its key in the
 * group.
 *
 * @public
 */
export interface ActionSpec<Payload, Secret extends string> {
  /** Carries the payload's type; never set. */
  readonly __payload?: (payload: Payload) => void;
  /** Carries the secrets' names; never set. */
  readonly __secret?: Secret;
}

/** What `action` records for its group. */
interface SpecInternals {
  readonly run: Run<unknown, string>;
  readonly expect: ((payload: unknown) => ExpectedChange | readonly ExpectedChange[]) | undefined;
}

const specs = new WeakMap<object, SpecInternals>();

/**
 * What an action may declare besides its run.
 *
 * @typeParam Payload - What the action is called with.
 *
 * @public
 */
export interface ActionOptions<Payload> {
  /**
   * The change to the data the run makes when it works, made with
   * `Source.patch`. It is laid over the data from the press until the first
   * report fetched after the run finished, and dropped at once if the run
   * fails or is superseded in an exclusive group. For a kept source it is
   * written at the press instead. If the run fails or is superseded before
   * writing that source itself, changed top-level fields still equal to
   * what the press wrote are restored (see `KeptSource.patch`). Kept data
   * follows the plain-data rule; an invalid value refuses the press before
   * its run starts. Left out, the deck
   * shows the world's data unchanged while the run is open.
   *
   * @param payload - What the action was called with.
   * @returns One expected change, or several for several sources.
   */
  expect?(payload: Payload): ExpectedChange | readonly ExpectedChange[];
}

/**
 * One action: its run, and what the data becomes when it works (see
 * `Source.patch`). The payload is the run's first parameter; `expect` and
 * the secrets the group declares are typed from it and from the group.
 *
 * @param run - What the action does to the world.
 * @param options - What the data is expected to become while the run is
 * open; left out, nothing is expected.
 * @returns The action, to be named in `defineActions`.
 *
 * @public
 */
export function action<Payload, Secret extends string = never>(run: Run<Payload, Secret>, options?: ActionOptions<Payload>): ActionSpec<Payload, Secret> {
  const spec: ActionSpec<Payload, Secret> = Object.freeze({});
  specs.set(spec, {
    run: run as Run<unknown, string>,
    expect: options?.expect === undefined ? undefined : (payload) => options.expect?.(payload as Payload) ?? [],
  });
  return spec;
}

/**
 * Calling an action with its payload makes an {@link ActionDo}, a `Do`
 * that can be given a follow-on; an action whose run takes no payload (or
 * `void`) takes nothing.
 *
 * @public
 */
export type Action<Payload> = (unknown extends Payload
  ? () => ActionDo
  : [Payload] extends [never]
    ? () => ActionDo
    : // An action whose run's payload is `void` takes nothing.
      // eslint-disable-next-line @typescript-eslint/no-invalid-void-type
      [Payload] extends [void]
      ? () => ActionDo
      : (payload: Payload) => ActionDo) & {
  /** The action's name, its key in `defineActions`, as a fired action and a `RunRequest` report it. */
  readonly actionName: string;
};

/**
 * The actions of a group, by name.
 *
 * @public
 */
export type Actions<Specs> = { readonly [Name in keyof Specs]: Specs[Name] extends ActionSpec<infer Payload, string> ? Action<Payload> : never };

/**
 * What the actions of one `defineActions` call share.
 *
 * @typeParam Secret - The names of the secrets the group declares.
 *
 * @public
 */
export interface ActionGroupOptions<Secret extends string> {
  /**
   * The secrets every action in the group is given, declared once. Each is
   * 1 to 64 letters and digits, starting with a letter. Left out, the
   * group's runs are given none.
   */
  readonly secrets?: readonly Secret[];
  /**
   * Whether a run of any action in the group aborts the group's run before
   * it, as a timer that is paused, reset or started again must. Left out,
   * `false`: runs overlap.
   */
  readonly exclusive?: boolean;
}

/** A group as the runtime holds it: one object per `defineActions` call, so exclusivity is per group. */
export interface GroupInternals {
  readonly secrets: readonly string[];
  readonly exclusive: boolean;
}

/** What a `Do` made by an action carries for the runtime. */
export interface ActionTarget {
  readonly kind: "action";
  readonly name: string;
  readonly run: Run<unknown, string>;
  readonly expect: ((payload: unknown) => ExpectedChange | readonly ExpectedChange[]) | undefined;
  readonly group: GroupInternals;
  /** The protected slot that must authorize this callback and own its completion. */
  readonly undo?: { readonly source: KeptSource<unknown>; readonly kind: "start" | "undo" };
}

/** What a `Do` made by a UI state's message carries for the runtime. */
export interface MessageTarget {
  readonly kind: "message";
  /** The state definition the message is for (state.ts's `StateDefinition`). */
  readonly state: object;
  readonly handler: string;
}

/** What a `Do` made by `showPage` carries for the runtime. */
export interface PageTarget {
  readonly kind: "page";
  readonly page: string;
}

/** What the runtime performs for a `Do`. */
export type DoTarget = ActionTarget | MessageTarget | PageTarget;

/** What the runtime keeps for a `Do`: what to perform, the payload it was made with, and, for an action, its follow-on. */
interface DoRecord {
  readonly target: DoTarget;
  readonly hasPayload: boolean;
  readonly payload: unknown;
  /** What is performed once the action's run has worked; empty for a message, a page, and an action given none. */
  readonly followOn: readonly Do[];
}

const targets = new WeakMap<object, DoRecord>();

/**
 * Make the `Do` a UI state message or `showPage` makes, and record what the
 * runtime performs for it. An action's `Do` is made by {@link makeActionDo}
 * instead, so that it carries `whenWorked`.
 *
 * @param target - What it performs: a message or a page, never an action.
 * @param payload - Its payload; only `has` decides whether it has one.
 * @param has - Whether a payload was given.
 * @returns The `Do`, frozen.
 */
export function makeDo(target: MessageTarget | PageTarget, payload: unknown, has: boolean): Do {
  return record({ kind: "do" }, { target, payload, hasPayload: has, followOn: [] });
}

/**
 * Make the `Do` an action call makes: one that can be given a follow-on,
 * with `whenWorked`, which makes a plain `Do` for the same action and
 * payload carrying it. `whenWorked` is not enumerable, so the `Do` still
 * compares equal to any other `Do`, as a `Do` with no follow-on always has.
 *
 * @param target - The action.
 * @param payload - Its payload; only `has` decides whether it has one.
 * @param has - Whether a payload was given.
 * @returns The `Do`, frozen.
 */
export function makeActionDo(target: ActionTarget, payload: unknown, has: boolean): ActionDo {
  const whenWorked = (effects: Effects): Do => {
    const followOn = isNothing(effects) ? [] : isList(effects) ? [...effects] : [effects];
    for (const effect of followOn) {
      if (!targets.has(effect)) throw new TypeError("whenWorked was given a value that no action, UI state message or showPage made, so the deck cannot perform it.");
    }
    return record({ kind: "do" }, { target, payload, hasPayload: has, followOn });
  };
  return record(Object.defineProperty({ kind: "do" as const }, "whenWorked", { value: whenWorked, enumerable: false }) as ActionDo, { target, payload, hasPayload: has, followOn: [] });
}

/** Freeze a `Do` and record what the runtime performs for it. */
function record<Made extends Do>(made: Made, kept: DoRecord): Made {
  Object.freeze(made);
  targets.set(made, kept);
  return made;
}

/** What a press, or a follow-on, reads as no effects: `undefined`, or a falsy value that `cond && effect` gives. */
export type Nothing = undefined | false | null | "" | 0;

/**
 * Whether a value stands for no effects, as a press and `whenWorked` both
 * read it. The one copy of that rule, so a press and a follow-on never
 * disagree on what is nothing.
 */
export const isNothing = (value: unknown): value is Nothing => value === undefined || value === false || value === null || value === "" || value === 0;

/** Whether `effects` is a list: `Array.isArray`, narrowed for a readonly list. */
const isList = (effects: Do | readonly Do[]): effects is readonly Do[] => Array.isArray(effects);

/**
 * A press's effects as a list. Besides `undefined`, the nothing a condition
 * yields (`session && focusSession(id)`) is no effect too.
 */
export const effectsOf = (effects: Effects | Nothing): readonly Do[] => (isNothing(effects) ? [] : isList(effects) ? effects : [effects]);

/**
 * What the runtime performs for a `Do`.
 *
 * @param effect - A `Do` a press returned.
 * @returns Its target.
 * @throws TypeError for a `Do` that no action, message or `showPage` made.
 */
export function doTarget(effect: Do): DoTarget {
  return recordOf(effect).target;
}

/**
 * The payload a `Do` was made with.
 *
 * @param effect - A `Do` a press returned.
 * @returns Whether a payload was given, and the payload (`undefined` when not).
 * @throws TypeError for a `Do` that no action, message or `showPage` made.
 */
export function doPayload(effect: Do): { readonly hasPayload: boolean; readonly payload: unknown } {
  const { hasPayload, payload } = recordOf(effect);
  return { hasPayload, payload };
}

/**
 * The follow-on a `Do` carries: what is performed once its action's run
 * has worked.
 *
 * @param effect - A `Do` a press returned.
 * @returns The follow-on, in order; empty for a message, a page, and an
 * action given none.
 * @throws TypeError for a `Do` that no action, message or `showPage` made.
 */
export function doFollowOn(effect: Do): readonly Do[] {
  return recordOf(effect).followOn;
}

function recordOf(effect: Do): DoRecord {
  const found = targets.get(effect);
  if (found === undefined) {
    throw new TypeError("A press returned a value that no action, UI state message or showPage made, so the deck cannot perform it.");
  }
  return found;
}

/** A secret's portable name: shared by source declarations and action groups. */
const SECRET_NAME = /^[A-Za-z][A-Za-z0-9]{0,63}$/;

/** Build one action group's execution policy and register its validated secrets for log protection. */
export function actionGroup(options: ActionGroupOptions<string>): GroupInternals {
  const secrets = options.secrets ?? [];
  for (const [index, name] of secrets.entries()) {
    if (!SECRET_NAME.test(name)) {
      throw new RangeError(`A group of actions declares the secret ${JSON.stringify(name)}; a secret's name is letters and digits, starting with a letter, such as "goveeApiKey".`);
    }
    if (secrets.indexOf(name) !== index) throw new RangeError(`A group of actions declares the secret ${JSON.stringify(name)} twice.`);
  }
  declareSecretNames(secrets);
  return Object.freeze({ secrets: [...secrets], exclusive: options.exclusive === true });
}

/**
 * Actions, named by their keys. Calling one makes a `Do`, which runs
 * nothing until a press returns it.
 *
 * @example
 * ```ts
 * // `tasks` is a source whose data is `{ open: Task[] }`; the task leaves
 * // the list at the press, until OmniFocus reports.
 * export const { completeTask } = defineActions({
 *   completeTask: action((id: string) => omnifocusClient.complete(id), {
 *     expect: (id) => tasks.patch(({ open }) => ({ open: open.filter((task) => task.id !== id) })),
 *   }),
 * });
 * // A key's tap: completeTask(task.id)
 * ```
 *
 * @param actions - Each action by its name.
 * @returns Each action as a function that makes its `Do`.
 * @throws TypeError when an entry was not made by {@link action}.
 *
 * @public
 */
export function defineActions<const Specs extends Readonly<Record<string, ActionSpec<never, never>>>>(actions: Specs): Actions<Specs>;
/**
 * Actions sharing a group's secrets or exclusivity, named by their keys.
 *
 * @example
 * ```ts
 * export const { setPower } = defineActions(
 *   { secrets: ["goveeApiKey"] },
 *   { setPower: action((on: boolean, { secrets }) => goveeApi.power(secrets.goveeApiKey, on)) },
 * );
 * ```
 *
 * @param options - What the group's actions share.
 * @param actions - Each action by its name.
 * @returns Each action as a function that makes its `Do`.
 * @throws RangeError when a secret's name is malformed or declared twice.
 * @throws TypeError when an entry was not made by {@link action}.
 *
 * @public
 */
export function defineActions<const Secret extends string, const Specs extends Readonly<Record<string, ActionSpec<never, Secret>>>>(
  options: ActionGroupOptions<Secret>,
  actions: Specs,
): Actions<Specs>;
export function defineActions(first: object, second?: object): Readonly<Record<string, unknown>> {
  const [options, named] = (second === undefined ? [{}, first] : [first, second]) as [ActionGroupOptions<string>, Readonly<Record<string, object>>];
  const group = actionGroup(options);
  const out: Record<string, unknown> = {};
  for (const [name, spec] of Object.entries(named)) {
    const internals = specs.get(spec);
    if (internals === undefined) throw new TypeError(`The action ${JSON.stringify(name)} was not made by action(...).`);
    const target: ActionTarget = Object.freeze({ kind: "action", name, run: internals.run, expect: internals.expect, group });
    const make = (...payload: readonly unknown[]) => makeActionDo(target, payload[0], payload.length > 0);
    out[name] = Object.assign(make, { actionName: name });
  }
  return Object.freeze(out);
}
