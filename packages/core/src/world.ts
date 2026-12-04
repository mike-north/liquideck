/**
 * The world: the port through which a running deck reaches outside itself.
 *
 * A deck changes the world only by performing an action's run, or by
 * keeping a kept source's data, and hears from it only by fetching a polled
 * source, holding a feed's connection, or reading what a kept source has
 * kept. A {@link World} also answers whether its storage owner still permits
 * another failed load attempt, without doing I/O. These operations decide
 * what the deck may do to reality; the runtime does not choose a live or
 * recording mode:
 *
 * - {@link liveWorld} performs runs, fetches and connects for real, reading
 *   the secrets a group or source declares from a secret store. It bounds
 *   the wait for each polled fetch and keeps kept sources where its
 *   {@link KeptStore} says, in memory without one.
 * - The test deck mounts a recording world (`@liquideck/testing`), which
 *   records each run and settles it when the test says, answers each fetch
 *   with the data the test last served, delivers over each connection
 *   the events the test emits, and keeps kept sources in memory.
 *
 * The runtime owns everything else about a run: its clock, its `after`,
 * its abort when it is superseded, what it resolves to, and the expected
 * change laid over the data while it is open. The world only carries the
 * run to reality and reports how it went.
 */
import { MissingSecretError, type SecretStore } from "./secret-store.js";
import { readKept } from "./kept-data.js";
import { createSource, scrubberOf, sourceDiagnostic, type FetchContext, type Source as LiveSource } from "./source-client.js";
import { diagnosticError, diagnosticOf } from "./diagnostic-error.js";
import { secretStoreRecorder } from "./secret-recorder.js";
import type { Run, RunContext } from "./actions.js";
import { sourceInternals, type KeptInternals } from "./source.js";
import type { Effects, Feed, KeptSource, Source } from "./types.js";
import { pendingUndo } from "./undo.js";

/**
 * One run of an action, as the deck hands it to the world to perform.
 *
 * @public
 */
export interface RunRequest {
  /** The action's name, its key in its group. */
  readonly action: string;
  /** The payload the press gave the action; `undefined` when none was given. */
  readonly payload: unknown;
  /** Whether the press gave the action a payload. */
  readonly hasPayload: boolean;
  /** The names of the secrets the action's group declares, which the run is given. */
  readonly secrets: readonly string[];
  /** The sources whose data the run expects to change, from the action's `expect`, kept sources among them. */
  readonly expects: readonly Source<unknown>[];
  /** The action's run, to be called with the payload and the context plus the secrets. */
  readonly run: Run<unknown, string>;
  /** The run's context from the deck: its clock, its `after`, the signal that aborts it, and its `read` and `write` of kept sources. */
  readonly context: Omit<RunContext<string>, "secrets">;
}

/**
 * A feed's connection, as the deck holds it open.
 *
 * @public
 */
export interface Connection {
  /** Deliver one event; it is stamped on the deck clock when it arrives. */
  readonly emit: (event: unknown) => void;
  /** Aborted when the deck no longer wants the connection: it stopped, or the device was replugged. */
  readonly signal: AbortSignal;
}

/**
 * Where a deck's runs, fetches, connections and kept data go.
 *
 * Payloads and data are erased to `unknown` at this boundary: the world
 * carries them between the deck and reality without knowing their types,
 * and the deck checks what comes back against each source's shape. Kept
 * data crosses it as plain JSON, with dates as ISO strings, and the deck
 * reads it back by the kept source's shape.
 *
 * @public
 */
export interface World {
  /**
   * The store this world reads the secrets its sources, feeds and action
   * groups declare from. The mount reads every name declared in the process,
   * including by other decks, at mount, when a name is declared, before each
   * fetch and connection, and before each log line. It skips these reads only
   * for the exact {@link noSecrets} object; a copy is read like any store.
   *
   * A line waits for its pending reads to settle or for 1000 ms to pass,
   * whichever happens first;
   * stop also releases it. The timer uses
   * elapsed time rather than the deck clock, and the event loop may delay it.
   * The line is written with values read so far removed. A value never read
   * may remain if its read is pending, rejects or finds nothing. Values read
   * remain patterns for later lines, in raw and JSON-escaped form, even if
   * the store stops returning them.
   *
   * A wrapper that rebuilds a world passes the inner world's store. If it
   * passes another store, values read by the inner world may reach the log.
   * Only reads made by {@link liveWorld} are shared with the mount. A custom
   * world that calls `read` itself is covered only by the mount's own reads:
   * a value it reads that the mount has not also read, for example after a
   * rotation or while the mount's read is pending or failed, can appear in
   * log lines. Wrap {@link liveWorld} rather than reading the store directly.
   */
  readonly secrets: SecretStore;
  /**
   * Whether a failed kept-source load may be attempted again. The world's
   * storage owner can refuse retries while another writer is active or after
   * releasing its files. A false answer also releases waiting presses with the
   * load failure instead of starting another attempt. Ordinary I/O failures
   * remain retryable. {@link liveWorld} asks {@link KeptStore.canRetryRead}.
   *
   * @returns Permission to attempt a load, not a promise it will succeed.
   * Omission permits retries. The query performs no I/O or ownership change.
   */
  canRetryLoad?(): boolean;
  /**
   * Perform a run. The deck ignores the outcome of a run it has already
   * superseded or stopped.
   *
   * @param request - The run: the action, its payload, the secrets its
   * group declares and the deck's context for it.
   * @returns What the action's run resolved to, which the deck performs
   * next. Rejects as the run rejected, or with a
   * {@link MissingSecretError} when a secret the group declares is not
   * stored.
   */
  perform(request: RunRequest): Promise<Effects | undefined>;
  /**
   * Fetch a polled source's data once.
   *
   * @param source - The polled source.
   * @param reads - The deck's `read` of kept sources, for the fetch's context.
   * @returns The data, which the deck snapshots and checks against the source's shape.
   * Rejects when the fetch fails, with a {@link MissingSecretError} when a
   * secret the source declares is not stored, which the deck reports on
   * the source's reading. Unreadable data and data outside the shape also
   * count as failed fetches. A failure leaves the last data in place, marked stale.
   */
  fetch(source: Source<unknown>, reads: Pick<FetchContext<never>, "read">): Promise<unknown>;
  /**
   * Hold a feed's connection open, delivering events through
   * `connection.emit`. The source counts as connected from this call until
   * the promise settles.
   *
   * @param source - The feed.
   * @param connection - Where events go, and the signal that ends the connection.
   * @returns A promise that resolves when the connection ends and rejects
   * when it fails, with a {@link MissingSecretError} when a secret the feed
   * declares is not stored, which the deck reports on the feed's reading;
   * either way the deck connects again later.
   */
  connect(source: Feed<unknown>, connection: Connection): Promise<void>;
  /**
   * Load what is kept for a kept source, as plain JSON (dates as ISO
   * strings), or `undefined` when nothing has been kept. The deck reads its data from
   * it by the kept source's shape, when the kept source is first read and,
   * while it could not be read, before each write and at a replug.
   * A still-read reaction may also retry after ordinary input or a successful
   * report from another source it reads, subject to {@link World.canRetryLoad}.
   * The running deck also retries protected reads on its clock. The same
   * permission query governs those retries and reloads at writes and replug.
   * With permission withdrawn, waiting presses proceed to their read-failure refusal.
   *
   * @param source - The kept source.
   * @returns What is kept. A rejected read marks the source stale. A
   * protected slot can display its last confirmed value or an undo awaiting
   * its completion save. A command needs a successful reload before using the slot again.
   */
  load(source: KeptSource<unknown>): Promise<unknown>;
  /**
   * Keep an ordinary kept source's data, as plain JSON, replacing what
   * was kept. The deck asks for one save of a kept source at a time.
   *
   * @param source - The kept source.
   * @param data - Its data as plain JSON: dates as ISO strings, an
   * undefined optional field left out.
   * @returns A promise that settles when the data is kept. Rejects when it
   * could not be kept; the deck then holds the value and marks the kept
   * source stale.
   */
  keep(source: KeptSource<unknown>, data: unknown): Promise<void>;
  /**
   * Conditionally save the complete protected slot. Fulfillment certifies that
   * the exact replacement is durable and authorizes a prepared start. A world
   * without this capability cannot authorize a protected start.
   *
   * @param source - The protected kept source.
   * @param data - The replacement slot as plain JSON.
   * @param previousId - The ID the slot must contain, or `null` for an empty slot.
   * @returns A promise that fulfills after durable replacement, or rejects if it cannot confirm it.
   */
  keepUndo?(source: KeptSource<unknown>, data: unknown, previousId: string | null): Promise<void>;
}

/**
 * Where a live world keeps its kept sources' data: one JSON text per kept
 * source, by name. The plugin keeps them in files under
 * `~/.local/state/liquideck-kept/<profile name>/`, one each, named by a
 * one-to-one encoding of the name: each capital letter becomes `_` and the
 * letter in lower case, so `Focus` is kept in `_focus.json`, and `focus` and
 * `Focus` never share a file, even on a volume that ignores case. A renamed
 * profile starts again from each kept source's `initial`. When what was kept
 * no longer fits a kept source's shape, the live world writes it under the
 * name with `.set-aside` after it, at the first write, replacing an earlier
 * one, before the new data. The plugin encodes that name like any other, so
 * `Focus`'s is kept in `_focus.set-aside.json`.
 *
 * @example
 * ```ts
 * const texts = new Map<string, string>();
 * const kept: KeptStore = {
 *   read: (name) => Promise.resolve(texts.get(name)),
 *   write: (name, text) => { texts.set(name, text); return Promise.resolve(); },
 * };
 * const world = liveWorld({ secrets: noSecrets, kept });
 * ```
 *
 * @public
 */
export interface KeptStore {
  /**
   * Ask whether this store permits another attempt after a failed read.
   * The store implementation answers for its current profile ownership:
   * false represents released storage or an unconfirmed previous profile writer,
   * never a transient I/O failure. {@link liveWorld} forwards this answer through
   * {@link World.canRetryLoad}. The query starts no read, changes no ownership
   * and supplies no revision evidence.
   *
   * @returns Whether another read attempt is permitted, without promising it will
   * succeed. Omitting this method permits retries.
   */
  canRetryRead?(): boolean;
  /**
   * The text kept under a name.
   *
   * @param name - A kept source's name: 1 to 64 letters and digits,
   * starting with a letter, with `.undo` appended for protected slots. Names are case-sensitive: `focus` and `Focus`
   * are two kept sources, so a store whose keys ignore case, like a file
   * name on macOS's default volume, must still keep each in its own place.
   * @returns The text, or `undefined` when none was kept. Rejects when it cannot be read.
   */
  read(name: string): Promise<string | undefined>;
  /**
   * Replace the text kept under a name, all at once, so a reader never sees part of it.
   *
   * @param name - A kept source's name: 1 to 64 letters and digits,
   * starting with a letter; or that name with `.set-aside` after it. Names
   * are case-sensitive, as for `read`.
   * @param text - The whole text.
   * @returns A promise that settles when the text is kept. Rejects when it could not be kept.
   */
  write(name: string, text: string): Promise<void>;
  /**
   * Replace a protected slot only if it still contains the previously read
   * text, and acknowledge only after the replacement and its publication
   * metadata are durable. Without this method a live world refuses to save undo.
   *
   * @param name - The kept source's name with `.undo` appended.
   * @param text - The whole new slot.
   * @param previous - The exact text previously read or saved, or `undefined` for an absent slot.
   */
  writeDurably?(name: string, text: string, previous: string | undefined): Promise<void>;
}

/**
 * What a live world needs from outside the deck: the secret store its
 * sources, feeds and action groups read their declared secrets from, and
 * where it keeps kept sources.
 *
 * @public
 */
export interface LiveWorldOptions {
  /** The store its sources, feeds and action groups read; it becomes {@link World.secrets} for log protection. A host with no secrets passes {@link noSecrets}. */
  readonly secrets: SecretStore;
  /**
   * Where kept sources are kept, by name. Left out, in memory for the
   * world's life, which is what a preview wants: each new world starts
   * every kept source from its `initial`.
   */
  readonly kept?: KeptStore;
}

/** A store that keeps text in memory, for a world made without one. */
function memoryStore(): KeptStore {
  const texts = new Map<string, string>();
  return {
    read: (name) => Promise.resolve(texts.get(name)),
    write: (name, text) => {
      texts.set(name, text);
      return Promise.resolve();
    },
  };
}

/** The runtime's view of a kept source, or a TypeError naming what was passed instead. */
function keptInternals(source: Source<unknown>): KeptInternals {
  const internals = sourceInternals(source);
  if (internals.kind !== "kept") throw new TypeError(`${source.name} is not a kept source; only a kept source is kept.`);
  return internals;
}

/**
 * Read every secret a group or feed declares, or fail with a
 * {@link MissingSecretError} naming the first one that is not stored.
 */
async function secretsFor(store: SecretStore, names: readonly string[], who: string): Promise<Readonly<Record<string, string>>> {
  const secrets: Record<string, string> = {};
  const record = secretStoreRecorder(store);
  for (const name of names) {
    const value = await store.read(name);
    record(name, value);
    if (value === undefined || value === "") {
      throw new MissingSecretError(who, { name, howToStore: store.howToStore(name) });
    }
    secrets[name] = value;
  }
  return secrets;
}

/** How long a live poll may keep the deck waiting for I/O, in elapsed milliseconds. */
const LIVE_FETCH_TIMEOUT_MS = 60_000;

/**
 * The world as it is: runs are performed, polled sources are fetched and
 * feeds connected, each with the secrets it declares read from the
 * store, and kept sources' data is kept in the options' `KeptStore`, or in
 * memory for the world's life without one.
 *
 * The live world starts a 60-second timer for each polled fetch. If the
 * timer fires first, the deck keeps its last value marked stale and polls
 * again on the source's cadence. The timer runs independently of the deck
 * clock and the event loop can delay it. The refresh can continue and
 * overlap a later poll. Its outcome is discarded, and secret reads still
 * contribute to log redaction.
 * The deck logs the first failure, changes in its reason, and recovery.
 *
 * @param options - The secret store, and where kept sources' data is kept.
 * @returns A world for `mountDeck`.
 *
 * @public
 */
export function liveWorld(options: LiveWorldOptions): World {
  const store = options.secrets;
  const keptStore = options.kept ?? memoryStore();
  /** The live source that fetches each polled source, made at its first fetch. */
  const lives = new Map<Source<unknown>, LiveSource<unknown>>();
  /** Text read for a kept source that does not fit its shape, by name, set aside at its next write. */
  const unfit = new Map<string, string>();

  const world: World = {
    secrets: store,
    canRetryLoad: () => keptStore.canRetryRead?.() !== false,
    async perform(request) {
      const secrets = await secretsFor(store, request.secrets, request.action);
      request.context.signal.throwIfAborted();
      const scrub = scrubberOf(secrets);
      const { now, signal, after, read, write } = request.context;
      const context = { now, signal, after, read, write, secrets };
      try {
        const next = await request.run(request.payload, context);
        return next ?? undefined;
      } catch (error) {
        const diagnostic = diagnosticOf(error);
        if (diagnostic !== undefined) throw diagnosticError(diagnostic, text => scrub.text(text));
        throw scrub.cause(error);
      }
    },
    async fetch(source, reads) {
      const internals = sourceInternals(source);
      if (internals.kind !== "polled") throw new TypeError(`${source.name} is a feed; only a polled source is fetched.`);
      let live = lives.get(source);
      if (live === undefined) {
        live = createSource(internals.definition, {
          secretStore: store,
          // The deck reports failures and recovery, so this source stays quiet.
          log: () => undefined,
        });
        lives.set(source, live);
      }
      const { promise: deadline, reject } = Promise.withResolvers<never>();
      const timer = setTimeout(() => {
        reject(new Error(`fetch timed out after ${String(LIVE_FETCH_TIMEOUT_MS / 1_000)} seconds`));
      }, LIVE_FETCH_TIMEOUT_MS);
      // The deadline never keeps a Node host alive on its own, so a stopped
      // mount leaves nothing holding the process however its poll was reached.
      // Browser timers are numbers and have no such hold.
      (timer as { unref?: () => void }).unref?.();
      try {
        // Only the wait is bounded. The source continues its normal refresh.
        const event = await Promise.race([live.refresh(reads), deadline]);
        if (event.type === "failure") {
          const diagnostic = sourceDiagnostic(event);
          if (diagnostic !== undefined) throw diagnosticError(diagnostic.value, diagnostic.protect);
          throw event.missingSecret === undefined ? new Error(event.message) : new MissingSecretError(source.name, event.missingSecret);
        }
        return event.data;
      } finally {
        clearTimeout(timer);
      }
    },
    async connect(source, connection) {
      const internals = sourceInternals(source);
      if (internals.kind !== "feed") throw new TypeError(`${source.name} is a polled source; only a feed connects.`);
      const secrets = await secretsFor(store, internals.secrets, source.name);
      connection.signal.throwIfAborted();
      try {
        await internals.connect({ emit: connection.emit, signal: connection.signal, secrets });
      } catch (error) {
        throw scrubberOf(secrets).cause(error);
      }
    },
    async load(source) {
      const internals = keptInternals(source);
      if (internals.protected) {
        const text = await keptStore.read(`${source.name}.undo`);
        const json: unknown = text === undefined ? undefined : JSON.parse(text);
        return json;
      }
      const text = await keptStore.read(source.name);
      if (text === undefined) return undefined;
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        // Text that is not JSON reaches the deck as itself, a string, which
        // fits no kept source's shape: the deck starts from `initial` and
        // logs why, and the text is set aside at the next write.
        unfit.set(source.name, text);
        return text;
      }
      if ("violations" in readKept(internals.schema, json)) unfit.set(source.name, text);
      else unfit.delete(source.name);
      return json;
    },
    async keep(source, data) {
      const internals = keptInternals(source);
      if (internals.protected) throw new Error("a protected undo slot requires a durable save");
      const setAside = unfit.get(source.name);
      if (setAside !== undefined) {
        await keptStore.write(`${source.name}.set-aside`, setAside);
        unfit.delete(source.name);
      }
      await keptStore.write(source.name, JSON.stringify(data));
    },
    async keepUndo(source, data, previousId) {
      const internals = keptInternals(source);
      if (!internals.protected) throw new Error("the undo slot is not protected");
      if (keptStore.writeDurably === undefined) throw new Error("the kept store cannot confirm a durable undo save");
      const name = `${source.name}.undo`;
      const previous = await keptStore.read(name);
      const json: unknown = previous === undefined ? {} : JSON.parse(previous);
      const read = readKept(internals.schema, json);
      if ("violations" in read) throw new Error("the saved undo does not fit its shape");
      if ((pendingUndo(read.data)?.id ?? null) !== previousId) throw new Error("the saved undo slot changed before publication");
      await keptStore.writeDurably(name, JSON.stringify(data), previous);
    },
  };
  return world;
}
