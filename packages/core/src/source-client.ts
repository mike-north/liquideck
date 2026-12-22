/**
 * Polled sources on the live world. This module compiles a polled source's
 * shape, checks each fetch's result, reads only declared secrets and scrubs
 * those values from failures before logging or delivering them. It owns no
 * deck state or scheduling: the runtime chooses when the live world fetches.
 */

import { schemaDiagnostics, schemaFor } from "./schema.js";
import { diagnostic, joinDiagnostics, renderProtectedDiagnostic, type Diagnostic } from "./diagnostic.js";
import { diagnosticError } from "./diagnostic-error.js";
import { checkSecretNames, declareSecretNames } from "./secret-names.js";
import type { ObjectSchema } from "./schema.js";
import { readDeclaredSecrets, settleReadSteps } from "./secret-reads.js";
import { MissingSecretError, type SecretStore } from "./secret-store.js";
import { availableSecretLabel, secretStoreValues } from "./secret-recorder.js";
import { logSourceToConsole } from "./source-console.js";
import type { DataOf, DataShape } from "./shape.js";
import type { KeptSource, MissingSecret, SourceEvent, SourceLogEntry } from "./types.js";

/**
 * What a polled source's fetch is given: what it needs from outside that it
 * must not read for itself.
 *
 * @typeParam Secret - The names of the secrets the source declares.
 *
 * @public
 */
export interface FetchContext<Secret extends string> {
  /**
   * The value of every secret the source declares, by name, read from the
   * surface's secret store for this fetch: `secrets.mactsApiKey`. Has a
   * value for every name the source declares and no other; no value is
   * empty, because the fetch does not run while a secret is missing or
   * stored empty. Empty for a source that declares none.
   */
  readonly secrets: Readonly<Record<Secret, string>>;
  /**
   * What a kept source holds now, including changes presses have already
   * written, so a polled source can depend on kept data: a believed state
   * to fall back on, a process id to check. Waits for the kept data to
   * load. When it could not be read, the deck reads it once more first,
   * and rejects if that read fails too. Rejects with a TypeError for a
   * source that is not a kept source, and with an Error for a kept source
   * whose name another source or feed of the deck already has. A fetch
   * cannot write.
   *
   * @example
   * ```ts
   * fetch: async ({ read }) => ({ dnd: (await assertedDnd()) ?? (await read(dndSet)).on ?? false }),
   * ```
   */
  readonly read: <Data>(source: KeptSource<Data>) => Promise<Data>;
}

/**
 * A polled source as its author writes it, for {@link defineSource}.
 *
 * @typeParam Shape - The shape of the data, inferred from `shape` so that
 * `fetch` is checked against it.
 * @typeParam Secret - The names of the secrets the source declares,
 * inferred from `secrets` so that `fetch` can read only those.
 *
 * @public
 */
export interface SourceSpec<Shape extends DataShape, Secret extends string = never> {
  /** The source's name, as logs, refusals and an expected change's `source` show it. Unique within a deck: `mountDeck` refuses two sources, feeds or kept sources with one name. Names are case-sensitive. */
  readonly name: string;
  /** The shape of the data each fetch resolves to; data outside it is a failed fetch. */
  readonly shape: Shape;
  /**
   * How often the deck fetches, in milliseconds; a positive number. Left
   * out, every 30 000 ms (30 s), which suits counts and states a person
   * reads at a glance.
   */
  readonly cadenceMs?: number;
  /**
   * The names of the secrets the fetch needs, such as an API key. Each is 1
   * to 64 letters and digits, starting with a letter, and declared once.
   * Left out, the source needs none.
   */
  readonly secrets?: readonly Secret[];
  /**
   * Get the data once from the outside world. It may reject or throw: a
   * failure leaves the last data in place, marked stale. The live world
   * runs it only when every declared secret is stored.
   *
   * @param context - The secrets the source declares, by name, and `read`,
   * for kept data the fetch depends on.
   * @returns The data, as the shape describes it.
   */
  fetch(context: FetchContext<Secret>): Promise<DataOf<Shape>>;
}

/**
 * A polled source as the live world mounts it: what {@link compileSource}
 * makes of a spec.
 *
 * The shape has been compiled into the published {@link SourceDefinition.schema};
 * the name and fetch are the author's. A definition holds no live data.
 * Each live world mounts its own {@link Source}, so subscribers and fetch
 * outcomes are never shared between running decks.
 *
 * @typeParam Data - The type of the data a fetch delivers.
 */
export interface SourceDefinition<Data> {
  /** The source's name, for logs and failure messages. */
  readonly name: string;

  /**
   * The JSON Schema of the data: a closed object requiring every field of
   * the source's shape but those marked as possibly missing.
   */
  readonly schema: ObjectSchema;

  /** How often the deck fetches, in ms: the spec's `cadenceMs`, or {@link DEFAULT_CADENCE_MS} when it named none. */
  readonly cadenceMs: number;

  /**
   * The names of the secrets the source declares, in the order declared,
   * each 1 to 64 letters and digits starting with a letter and none twice;
   * empty when it needs none.
   */
  readonly secrets: readonly string[];

  /**
   * The spec's fetch, exactly as written. Callers other than
   * {@link createSource} should prefer a live source's `refresh`, which
   * reads the secrets and adds the error shape and the logging.
   *
   * @param context - The secrets the source declares, by name. Must hold a
   * value for every name in {@link SourceDefinition.secrets}: the fetch
   * reads each as present, and the type here cannot check it.
   * @returns The data for one fetch.
   */
  fetch(context: FetchContext<string>): Promise<Data>;
}

/**
 * Compile a polled source's spec into the definition the live world mounts.
 *
 * The shape is compiled into the schema each fetch's result is checked
 * against, and the cadence is settled.
 *
 * @param spec - The source's name, shape, fetch, secrets and cadence.
 * @returns The definition, ready for {@link createSource}.
 * @throws RangeError when `cadenceMs` is given and is not a positive number,
 * or a secret's name is malformed or named twice, or the shape names a
 * field only `?` or names one field twice, with and without its `?`.
 */
export function compileSource<const Shape extends DataShape, const Secret extends string = never>(
  spec: SourceSpec<Shape, Secret>,
): SourceDefinition<DataOf<Shape>> {
  const cadenceMs = spec.cadenceMs ?? DEFAULT_CADENCE_MS;
  if (!(cadenceMs > 0)) {
    throw new RangeError(`Source ${JSON.stringify(spec.name)} needs a positive number of ms as its cadence; got ${String(spec.cadenceMs)}.`);
  }
  const secrets: readonly string[] = spec.secrets ?? [];
  checkSecretNames(`Source ${JSON.stringify(spec.name)}`, secrets);
  const schema = schemaFor(spec.shape);
  declareSecretNames(secrets);
  return {
    name: spec.name,
    schema,
    cadenceMs,
    secrets,
    fetch: (context) => spec.fetch(context),
  };
}

/**
 * How often the deck fetches a polled source that named no cadence: every
 * thirty seconds.
 *
 * Chosen for the data a deck key usually shows, counts and states from apps
 * on the same machine, which a person reads at a glance and does not expect
 * to move by the second; a fetch that often costs nothing noticeable. A
 * source whose data warrants another rate names its own `cadenceMs`.
 */
export const DEFAULT_CADENCE_MS = 30_000;

/**
 * Where a source's log lines go. The default writes to the console.
 */
export type SourceLog = (entry: SourceLogEntry) => void;

/**
 * Choices for mounting a source.
 */
export interface SourceOptions {
  /**
   * Where log lines go. Defaults to the console: data at debug level, a
   * failure with its cause at error level.
   */
  readonly log?: SourceLog;

  /**
   * Where the secrets the source declares are read, on every refresh, so a
   * secret stored while the deck runs is used from the next one. Defaults
   * to a store holding nothing, so a source that declares secrets fails
   * every refresh until a surface hands in a store.
   */
  readonly secretStore?: SecretStore;
}

/**
 * A live source: one mounted polled source, delivering events to its subscribers.
 *
 * The live world requests a poll when the runtime schedules one. This client
 * checks what the producer returned and can also deliver standalone events.
 *
 * @typeParam Data - The type of the data, as the source's shape describes it.
 */
export interface Source<Data> {
  /** The source's name. */
  readonly name: string;

  /** The source's published JSON Schema. */
  readonly schema: ObjectSchema;

  /** How often the deck refreshes this source, in ms; the definition's. */
  readonly cadenceMs: number;

  /**
   * Hear every event the source emits from now on.
   *
   * @param listener - Called once per refresh with the event it produced.
   * @returns A function that stops the listener hearing further events.
   */
  subscribe(listener: (event: SourceEvent<Data>) => void): () => void;

  /**
   * Fetch once and emit exactly one event: data when the fetch delivered data
   * inside the schema, a failure otherwise. The event is logged, delivered to
   * every subscriber, and returned. Never rejects on the fetch's account.
   *
   * @param deck - The running deck's `read`, for the fetch's context. Left
   * out, a `read` that rejects: the source is refreshed outside a deck.
   * @returns The event this refresh produced.
   */
  refresh(deck?: DeckReads): Promise<SourceEvent<Data>>;

  /** Stage a checked producer result for the world to race against its deadline. */
  poll(deck: DeckReads): Promise<FetchOutcome<Data>>;
}

/** What a running deck lends a fetch: its `read` of kept sources. */
export interface DeckReads {
  readonly read: FetchContext<never>["read"];
}

/** The `read` of a source refreshed outside a running deck: there is no kept data to read. */
const NO_DECK: DeckReads = {
  read: (source) => Promise.reject(new Error(`${source.name} is kept by a running deck, and this fetch was made outside one.`)),
};

/**
 * Mount a source definition as a live source.
 *
 * Each call is an independent instance with its own subscribers; mounting the
 * same definition twice shares nothing but the definition.
 *
 * @param definition - The polled source to mount.
 * @param options - Where the log goes and where the source's declared
 * secrets are read; by default the console and a store that holds nothing.
 * @returns A live source.
 */
export function createSource<Data>(definition: SourceDefinition<Data>, options: SourceOptions = {}): Source<Data> {
  const log = options.log ?? logSourceToConsole;
  const store = options.secretStore ?? NO_SECRETS;
  const listeners = new Set<(event: SourceEvent<Data>) => void>();

  /** Deliver standalone events and world outcomes on the same promise turn. */
  async function deliver<Result>(deck: DeckReads, report: (outcome: FetchOutcome<Data>) => Result): Promise<Result> {
    return report(await settleReadSteps(fetchOutcome(definition, store, deck)));
  }

  function refresh(deck: DeckReads = NO_DECK): Promise<SourceEvent<Data>> {
    return deliver(deck, outcome => {
      const failure = "failure" in outcome ? outcome.failure : undefined;
      const event: SourceEvent<Data> = "data" in outcome ? { type: "data", data: outcome.data } : {
        type: "failure", message: outcome.failure.message,
        ...(outcome.failure.missingSecret === undefined ? {} : { missingSecret: outcome.failure.missingSecret }),
      };
      const cause = failure?.cause;
      log(cause === undefined ? { source: definition.name, event } : { source: definition.name, event, cause });
      for (const listener of listeners) {
        listener(event);
      }
      return event;
    });
  }

  return {
    name: definition.name,
    schema: definition.schema,
    cadenceMs: definition.cadenceMs,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    refresh,
    poll: deck => deliver(deck, outcome => outcome),
  };
}

/** A failure as seen by the standalone client and the live world. */
interface FetchFailure {
  readonly message: string;
  readonly cause?: unknown;
  readonly missingSecret?: MissingSecret;
  /** Complete malformed-data detail for a mount to render when writing. */
  readonly diagnostic?: { readonly value: Diagnostic; readonly protect: (text: string) => string };
}

/** The staged outcome keeps producer data opaque while promises carry it to the world. */
type FetchOutcome<Data> = { readonly data: Data } | { readonly failure: FetchFailure };

/**
 * Return the data or throw the world's error once the poll has won its race.
 * The ordinary Error keeps its full, scrubbed message and carries structured
 * diagnostic text by identity for the mount's separate log protection.
 * @internal
 */
export function polledData<Data>(outcome: FetchOutcome<Data>, source: { readonly name: string }): Data {
  if ("data" in outcome) return outcome.data;
  const { message, diagnostic, missingSecret } = outcome.failure;
  if (diagnostic !== undefined) throw diagnosticError(diagnostic.value, diagnostic.protect);
  throw missingSecret === undefined ? new Error(message) : new MissingSecretError(source.name, missingSecret);
}

/** The store a source mounted without one reads: nothing is ever stored in it. */
const NO_SECRETS: SecretStore = {
  read: () => Promise.resolve(undefined),
  howToStore: () => "This source was mounted with no secret store, so nothing can hand it one.",
};

/**
 * Run the definition's fetch and capture one outcome. A secret
 * the source declares that is not stored, or a store that cannot be read,
 * becomes a failure naming the secret, and the fetch does not run. A throw,
 * synchronous or rejected, becomes a failure with the error's message; data
 * outside the schema becomes a failure quoting the violations. Every value
 * a secret has is scrubbed from what a failure says and from its cause.
 */
function* fetchOutcome<Data>(definition: SourceDefinition<Data>, store: SecretStore, deck: DeckReads): Generator<unknown, FetchOutcome<Data>, unknown> {
  const recordedValues = secretStoreValues(store);
  const inputs = yield* readDeclaredSecrets(store, () => definition.secrets, (failure): FetchFailure => {
    const { name } = failure;
    if (failure.kind === "unreadable") {
      return {
        message: `${definition.name} could not read the secret ${JSON.stringify(name)}: ${describeError(failure.error)}`,
        cause: failure.error,
      };
    }
    const howToStore = store.howToStore(name);
    return {
      message: `${definition.name} needs the secret ${JSON.stringify(name)}, which is not stored. ${howToStore}`,
      missingSecret: { name, howToStore },
    };
  });
  if ("failure" in inputs) return inputs;
  const { secrets } = inputs;
  const scrub = scrubberOf(secrets);

  try {
    // This step resumes with the producer's inferred data, still unchecked.
    const data = (yield definition.fetch({ secrets, read: deck.read })) as Data;
    // The live world owes its caller a checked producer result. A host can
    // still intercept the error, or change the data before the mount sees it.
    const violations = schemaDiagnostics(definition.schema, data);
    if (violations.length > 0) {
      const value = diagnostic(`${definition.name} returned data outside its schema: `, joinDiagnostics(violations, "; "));
      const known: Record<string, string> = { ...secrets };
      for (const [name, secret] of Object.entries(recordedValues())) {
        if (Object.values(known).includes(secret)) continue;
        Object.defineProperty(known, availableSecretLabel(known, name), { value: secret, enumerable: true });
      }
      const matcher = scrubberOf(known);
      const protect = (text: string) => matcher.text(text);
      return { failure: {
        message: renderProtectedDiagnostic(value, matcher),
        cause: scrub.cause(violations.map(violation => renderProtectedDiagnostic(violation, matcher))),
        diagnostic: { value, protect },
      } };
    }
    return { data };
  } catch (error: unknown) {
    return { failure: { message: scrub.text(describeError(error)), cause: scrub.cause(error) } };
  }
}

/**
 * What keeps a callback's secrets out of a failure: text with every value
 * replaced, and a cause cut down to what can be scrubbed.
 */
interface Scrubber {
  /** The text without any declared value, normally naming each replacement. */
  text(text: string): string;
  /** Protect a whole line while retaining the boundaries of its captured parts. */
  parts(parts: readonly string[]): readonly string[];
  /** The cause as the log may hold it. */
  cause(cause: unknown): unknown;
}

/**
 * The scrubber for one callback's secrets. With none it changes nothing. With
 * secrets, a cause keeps only what can be scrubbed: an error becomes a
 * plain error with its name, message, stack and cause scrubbed, and any
 * other value its scrubbed text, since an error's other properties (an
 * HTTP client's copy of the request headers, say) may hold a secret.
 *
 * @internal
 */
export function scrubberOf(secrets: Readonly<Record<string, string>>): Scrubber {
  const entries = Object.entries(secrets).filter(([, value]) => value !== "").flatMap(([name, value]) => [[name, value] as const, [name, JSON.stringify(value).slice(1, -1)] as const]).sort(([, first], [, second]) => second.length - first.length);
  if (entries.length === 0) {
    return { text: (text) => text, parts: parts => parts, cause: (cause) => cause };
  }
  function parts(input: readonly string[]): readonly string[] {
    const raw = input.join("");
    const matches: { start: number; end: number; name: string }[] = [];
    for (const [name, value] of entries) {
      for (let start = raw.indexOf(value); start !== -1; start = raw.indexOf(value, start + 1)) {
        matches.push({ start, end: start + value.length, name });
      }
    }
    matches.sort((first, second) => first.start - second.start || second.end - first.end);
    const spans: typeof matches = [];
    for (const match of matches) {
      const previous = spans.at(-1);
      if (previous !== undefined && match.start < previous.end) previous.end = Math.max(previous.end, match.end);
      else spans.push({ ...match });
    }
    const replace = (label: (name: string) => string): string => {
      let result = "";
      let position = 0;
      for (const span of spans) {
        result += raw.slice(position, span.start) + label(span.name);
        position = span.end;
      }
      return result + raw.slice(position);
    };
    const scrubbed = replace(name => `[secret ${name}]`);
    let label: (name: string) => string = name => `[secret ${name}]`;
    // A secret may itself occur in a replacement label. A separator absent
    // from every value prevents replacements from creating another value.
    if (entries.some(([, value]) => scrubbed.includes(value))) {
      let separator = "";
      for (let offset = 0; offset <= 0x10ffff; offset += 1) {
        const candidate = String.fromCodePoint((0x2588 + offset) % 0x110000);
        if (entries.every(([, value]) => !value.includes(candidate))) { separator = candidate; break; }
      }
      label = () => separator;
    }
    // A match may cross part boundaries; assign its replacement where it
    // starts and remove every covered character before any part is shortened.
    let offset = 0;
    return input.map(part => {
      const start = offset;
      const end = start + part.length;
      offset = end;
      let position = start;
      let result = "";
      for (const span of spans) {
        if (span.end <= start) continue;
        if (span.start >= end) break;
        result += raw.slice(position, Math.max(position, span.start));
        if (span.start >= start) result += label(span.name);
        position = Math.max(position, Math.min(end, span.end));
      }
      return result + raw.slice(position, end);
    });
  }
  const text = (raw: string) => parts([raw]).join("");
  function cause(raw: unknown, depth = 0): unknown {
    if (Array.isArray(raw)) {
      return raw.map((item: unknown) => cause(item, depth + 1));
    }
    if (!(raw instanceof Error)) {
      return text(String(raw));
    }
    const options = depth < 4 && raw.cause !== undefined ? { cause: cause(raw.cause, depth + 1) } : {};
    const plain = raw instanceof MissingSecretError
      ? new MissingSecretError("", { name: text(raw.missingSecret.name), howToStore: text(raw.missingSecret.howToStore) })
      : new Error(text(raw.message), options);
    if (raw instanceof MissingSecretError) {
      plain.message = text(raw.message);
      if ("cause" in options) plain.cause = options.cause;
    }
    plain.name = text(raw.name);
    if (raw.stack !== undefined) {
      plain.stack = text(raw.stack);
    }
    return plain;
  }
  return { text, parts, cause: (raw) => cause(raw) };
}

/** A thrown value as a failure message: an Error's message, anything else as text. */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
