/** Read declared names for a mount's log boundary, independently of its world. */
import { observeSecretNames } from "./secret-names.js";
import { noSecrets, type SecretStore } from "./secret-store.js";
import { observeSecretStore, type SecretRecorder } from "./secret-recorder.js";

/** A slow store cannot delay log output beyond one second. */
const LOG_SECRET_READ_DEADLINE_MS = 1_000;

/**
 * Keep output held while reads settle, up to the deadline or the mount's
 * stop. Values arriving later still protect subsequent output.
 */
export function logSecretReads(store: SecretStore, sink: { readonly record: SecretRecorder; hold(): () => void; values(): Readonly<Record<string, string>> }): { refresh(): void; close(): void } {
  if (store === noSecrets) return { refresh: () => undefined, close: () => undefined };
  const unobserve = observeSecretStore(store, sink);
  const names = new Set<string>();
  const holds = new Set<() => void>();
  let closed = false;
  const read = (name: string) => {
    const releaseSink = sink.hold();
    const release = () => {
      if (!holds.delete(release)) return;
      clearTimeout(timer);
      releaseSink();
    };
    holds.add(release);
    const timer = setTimeout(release, LOG_SECRET_READ_DEADLINE_MS);
    void Promise.resolve().then(() => store.read(name)).then(value => {
      sink.record(name, value);
      release();
    }, release);
  };
  const subscription = observeSecretNames(name => { names.add(name); read(name); });
  for (const name of subscription.names) names.add(name);
  const refresh = () => { if (!closed) for (const name of names) read(name); };
  refresh();
  return { refresh, close: () => {
    closed = true;
    subscription.close();
    unobserve();
    for (const release of holds) release();
  } };
}
