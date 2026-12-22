/**
 * Validation and registration of secret names. A process may define several decks;
 * each mount reads these names from the store it was given, which remains
 * that deck's store even when other decks contributed names.
 */

/** A portable identifier a store can use directly as a file name or key. @internal */
export const SECRET_NAME = /^[A-Za-z][A-Za-z0-9]{0,63}$/;

/**
 * Each secret in one definition needs a portable, case-sensitive name of its own.
 * Report the first invalid declaration before any names are registered.
 *
 * @param who - The source, feed or action group named in the error.
 * @param secrets - Names in declaration order.
 * @param example - A valid name from the declaring API's vocabulary.
 * @internal
 */
export function checkSecretNames(who: string, secrets: readonly string[], example = "mactsApiKey"): void {
  for (const [index, name] of secrets.entries()) {
    if (!SECRET_NAME.test(name)) {
      throw new RangeError(`${who} declares the secret ${JSON.stringify(name)}; a secret's name is letters and digits, starting with a letter, such as "${example}".`);
    }
    if (secrets.indexOf(name) !== index) {
      throw new RangeError(`${who} declares the secret ${JSON.stringify(name)} twice.`);
    }
  }
}

const names = new Set<string>();
const observers = new Set<(name: string) => void>();

/** Record valid declarations and notify mounts when a name is first seen. */
export function declareSecretNames(declared: readonly string[]): void {
  for (const name of declared) {
    if (names.has(name)) continue;
    names.add(name);
    for (const observe of observers) observe(name);
  }
}

/** Subscribe to future names and obtain those already declared. */
export function observeSecretNames(observe: (name: string) => void): { readonly names: readonly string[]; close(): void } {
  observers.add(observe);
  return { names: [...names], close: () => { observers.delete(observe); } };
}
