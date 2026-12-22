/** Connects a world's store reads to mounts that protect output with that store. */
import type { SecretStore } from "./secret-store.js";

/** A recorder receives each value read from a store, including missing values. */
export type SecretRecorder = (name: string, value: string | undefined) => void;

/**
 * Keep earlier values available for redaction when a name is reused. The
 * first value keeps the name and each collision adds a trailing underscore.
 * @internal
 */
export function availableSecretLabel(values: Readonly<Record<string, string>>, name: string): string {
  let label = name;
  while (Object.hasOwn(values, label)) {
    label += "_";
  }
  return label;
}

/** A mount records reads and supplies its retained values for whole diagnostics. */
interface SecretObserver {
  readonly record: SecretRecorder;
  values(): Readonly<Record<string, string>>;
}

/** Active mounts observe only the store their world was given. */
const observers = new WeakMap<SecretStore, Set<SecretObserver>>();

/** Subscribe one mount to reads from its world's store until it stops. */
export function observeSecretStore(store: SecretStore, observer: SecretObserver): () => void {
  const listeners = observers.get(store) ?? new Set<SecretObserver>();
  observers.set(store, listeners);
  listeners.add(observer);
  return () => { listeners.delete(observer); };
}

/** Capture the mounts interested when a world operation begins, including if it settles after stop. */
export function secretStoreRecorder(store: SecretStore): SecretRecorder {
  const listeners = [...(observers.get(store) ?? [])];
  return (name, value) => { for (const listener of listeners) listener.record(name, value); };
}

/** Capture the mounts whose retained values protect a world operation's diagnostics. */
export function secretStoreValues(store: SecretStore): () => Readonly<Record<string, string>> {
  const listeners = [...(observers.get(store) ?? [])];
  return () => {
    const values: Record<string, string> = Object.create(null) as Record<string, string>;
    for (const listener of listeners) {
      for (const [name, value] of Object.entries(listener.values())) {
        values[availableSecretLabel(values, name)] = value;
      }
    }
    return values;
  };
}
