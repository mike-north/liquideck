/** Read declared secrets in order, with one await for each store operation. */
import { secretStoreRecorder } from "./secret-recorder.js";
import type { SecretStore } from "./secret-store.js";

/** Why the declared secrets could not all be read. */
type ReadFailure =
  | { readonly kind: "unreadable"; readonly name: string; readonly error: unknown }
  | { readonly kind: "missing"; readonly name: string };

/** A failure has already been reported in the consumer's own form. */
type SecretRead<Failure> = { readonly secrets: Readonly<Record<string, string>> } | { readonly failure: Failure };

/**
 * Resolve only the I/O steps an operation yields. A poll can start its fetch
 * in the continuation of the last read, without another promise turn between
 * reading its secrets and invoking deck code. Rejected steps resume at the
 * originating yield, so the operation owns its error handling.
 * @internal
 */
export async function settleReadSteps<Result>(steps: Generator<unknown, Result, unknown>): Promise<Result> {
  let step = steps.next();
  while (!step.done) {
    let value: unknown;
    try {
      value = await step.value;
    } catch (error: unknown) {
      step = steps.throw(error);
      continue;
    }
    step = steps.next(value);
  }
  return step.value;
}

/**
 * Read and record each declared name, including the first one that is missing.
 * Capture the interested mounts before consulting the declarations so late
 * values can still protect their logs. Report failure before closing the
 * declarations iterator, which can itself run code supplied by the caller.
 * @internal
 */
export function* readDeclaredSecrets<Failure>(
  store: SecretStore,
  names: () => readonly string[],
  fail: (failure: ReadFailure) => Failure,
): Generator<unknown, SecretRead<Failure>, unknown> {
  const secrets: Record<string, string> = {};
  const record = secretStoreRecorder(store);
  for (const name of names()) {
    let value: string | undefined;
    try {
      // The store's read is the only input resumed at this step.
      value = (yield store.read(name)) as string | undefined;
      record(name, value);
    } catch (error: unknown) {
      return { failure: fail({ kind: "unreadable", name, error }) };
    }
    if (value === undefined || value === "") return { failure: fail({ kind: "missing", name }) };
    secrets[name] = value;
  }
  return { secrets };
}
