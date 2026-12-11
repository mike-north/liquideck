/**
 * Small things the runtime's unit tests share: a one-text tree, a deck of
 * one page, a secret store written for the test, and the worlds a test
 * mounts a deck with.
 *
 * The tests here draw trees as plain nodes rather than JSX, since the
 * runtime's own tests check the runtime, not the drawing half; a deck's
 * tests draw with JSX.
 */
import type { Connection, Deck, Effects, Feed, Key, MountedDeck, Node, Placement, RunRequest, SecretStore, Source, World } from "../../src/index.js";
import { HOLD_MS, STREAM_DECK_PLUS_XL, action, at, defineActions, defineDeck, noSecrets, page } from "../../src/index.js";

/** A tree that shows one string, so a test can read what a control shows from `texts`. */
export const label = (text: string): Node => ({ type: "text", x: 72, y: 72, children: [text] });

/** A deck of one page, `p`, with the given placements. */
export const onePage = (...placements: readonly Placement[]): Deck => defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", placements)] });

/** A deck of one page with one key at 0,0. */
export const oneKey = (control: Key): Deck => onePage(at(0, 0, control));

/** Monday 2 November 2026, 10:40 local time: on the beat. */
export const MONDAY = new Date("2026-11-02T10:40");

/** A moment some milliseconds after Monday 10:40. */
export const later = (ms: number): Date => new Date(MONDAY.getTime() + ms);

/** A store holding the given values, written for the test. */
export function storeWith(values: Readonly<Record<string, string>>): SecretStore {
  return { read: (name) => Promise.resolve(values[name]), howToStore: (name) => `Store ${name} first.` };
}

/** An action that only records: opening an app by bundle id, as a deck's launcher would. */
export const { openApp } = defineActions({ openApp: action<string>(() => undefined) });

/** Let every settled promise's continuation run: what the world answered reaches the deck. */
export const flush = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });

/** Press and release a key of the page showing before the hold threshold: a tap. */
export function tap(deck: MountedDeck, row: number, column: number): void {
  deck.keyDown(row, column);
  deck.keyUp(row, column);
}

/** Press a key, keep it down for the hold threshold on the deck clock, and release it: a hold. */
export function hold(deck: MountedDeck, row: number, column: number): void {
  deck.keyDown(row, column);
  deck.advanceTo(new Date(deck.clock.getTime() + HOLD_MS));
  deck.keyUp(row, column);
}

/** One run a recording world holds, for the test to settle. */
export interface RecordedRun {
  readonly request: RunRequest;
  /** The run worked, resolving to what it performs next. */
  work(next?: Effects): void;
  /** The run failed. */
  fail(message: string): void;
}

/** A world that records runs, fetches and connections and answers none until the test does. */
export interface RecordingWorld {
  readonly world: World;
  /** Every run performed, in order. */
  readonly runs: RecordedRun[];
  /** Every fetch asked for, in order; each stays open until the test answers it. */
  readonly fetched: Source<unknown>[];
  /** Open-ended connections in request order. Each port lets the test emit to its feed or observe cancellation. */
  readonly connected: { readonly feed: Feed<unknown>; readonly port: Connection }[];
  /**
   * What the world keeps for each kept source, by name, as plain JSON: what
   * `kept` answers and `keep` replaces. A test puts what was kept before
   * the deck mounts here.
   */
  readonly stored: Map<string, unknown>;
  /** Every save the deck asked for, in order: the kept source's name and the plain JSON. */
  readonly saves: { readonly source: string; readonly data: unknown }[];
  /** How many times the deck asked what is kept, by kept source name. */
  readonly keptReads: Map<string, number>;
  /** Why reading what is kept fails, and why keeping fails; `undefined` while each works. */
  readonly failing: { read: string | undefined; save: string | undefined };
  /**
   * Answer every open fetch of a source with data, as the world would.
   *
   * @throws Error when no fetch of the source is open: the deck fetches again one cadence after an answer.
   */
  answer(source: Source<unknown>, data: unknown): void;
}

/**
 * The first dispatch of a named action, restricted to the given payload when supplied.
 * A missing match fails the scenario at the step that needs the run.
 * @internal
 */
export function runOf(recording: RecordingWorld, name: string, payload?: unknown): RecordedRun {
  const found = recording.runs.find(({ request }) => request.action === name && (payload === undefined || request.payload === payload));
  if (found === undefined) {
    throw new Error(`Missing run of ${name}${payload === undefined ? "" : ` (${JSON.stringify(payload)})`}`);
  }
  return found;
}

/**
 * The context the world received for the matching dispatch, used to exercise the action's writes and cancellation.
 * @internal
 */
export function contextOf(recording: RecordingWorld, name: string, payload?: unknown): RunRequest["context"] {
  return runOf(recording, name, payload).request.context;
}

/**
 * A world that records what the deck asks of it and answers only when the
 * test says: the runtime's own tests see the deck's side of each exchange.
 * What it keeps for kept sources it holds in memory and answers at once.
 */
export function recordingWorld(): RecordingWorld {
  const runs: RecordedRun[] = [];
  const fetched: Source<unknown>[] = [];
  const connected: RecordingWorld["connected"] = [];
  const open = new Map<Source<unknown>, ((data: unknown) => void)[]>();
  const stored = new Map<string, unknown>();
  const saves: { readonly source: string; readonly data: unknown }[] = [];
  const keptReads = new Map<string, number>();
  const failing: { read: string | undefined; save: string | undefined } = { read: undefined, save: undefined };
  return {
    runs,
    fetched,
    connected,
    stored,
    saves,
    keptReads,
    failing,
    answer: (source, data) => {
      const waiting = open.get(source) ?? [];
      if (waiting.length === 0) throw new Error(`No fetch of ${source.name} is open to answer.`);
      open.delete(source);
      for (const resolve of waiting) resolve(data);
    },
    world: {
      secrets: noSecrets,
      perform: (request) =>
        new Promise<Effects | undefined>((resolve, reject) => {
          runs.push({ request, work: (next) => { resolve(next); }, fail: (message) => { reject(new Error(message)); } });
        }),
      fetch: (source) => {
        fetched.push(source);
        return new Promise((resolve) => { open.set(source, [...(open.get(source) ?? []), resolve]); });
      },
      connect: (feed, port) => {
        connected.push({ feed, port });
        return new Promise(() => undefined);
      },
      load: (source) => {
        keptReads.set(source.name, (keptReads.get(source.name) ?? 0) + 1);
        if (failing.read !== undefined) return Promise.reject(new Error(failing.read));
        return Promise.resolve(stored.get(source.name));
      },
      keep: (source, data) => {
        if (failing.save !== undefined) return Promise.reject(new Error(failing.save));
        saves.push({ source: source.name, data });
        stored.set(source.name, data);
        return Promise.resolve();
      },
    },
  };
}

/** How a run through a watched world went: `superseded` when the deck aborted it before it settled. */
export type Outcome = "open" | "worked" | "failed" | "superseded";

/** A world wrapped to watch how each run goes. */
export interface WatchedWorld {
  readonly world: World;
  /** Each run's action and outcome, in the order performed. */
  readonly runs: { readonly action: string; outcome: Outcome; failure?: string }[];
}

/** Wrap a world so a test can read how each run it performed went. */
export function watching(inner: World): WatchedWorld {
  const runs: WatchedWorld["runs"] = [];
  return {
    runs,
    world: {
      ...inner,
      perform: (request) => {
        const entry: WatchedWorld["runs"][number] = { action: request.action, outcome: "open" };
        runs.push(entry);
        return inner.perform(request).then(
          (next) => {
            entry.outcome = "worked";
            return next;
          },
          (error: unknown) => {
            entry.outcome = request.context.signal.aborted ? "superseded" : "failed";
            entry.failure = error instanceof Error ? error.message : String(error);
            throw error;
          },
        );
      },
    },
  };
}

/** Each watched run as `action:outcome`. */
export const outcomes = (watched: WatchedWorld): string[] => watched.runs.map((run) => `${run.action}:${run.outcome}`);
