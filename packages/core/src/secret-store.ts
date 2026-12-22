/**
 * The secret store: where the live world reads the secrets a deck's
 * sources and action groups declare. A leaf, so the live world and the
 * polled-source machinery it drives share one contract.
 */
import type { MissingSecret } from "./types.js";

/**
 * Where a world reads the secrets a source or action group declares.
 *
 * `liveWorld` reads it before each fetch, connection or run that declares
 * secrets, so a secret stored while the deck runs is used from the next
 * one. Deck code never reads a store; it is handed the values it declared.
 * A mounted deck also reads declared names to protect its log, even when no
 * fetch, connection or action has used a name yet. It skips these reads for
 * {@link noSecrets}.
 * The user's own store (`userSecrets` from `@liquideck/secrets`) lives
 * outside every project, so a secret is never under version control and
 * never packed into the plugin. A test hands in values of its own.
 *
 * @public
 */
export interface SecretStore {
  /**
   * The value stored under a name.
   *
   * @param name - A secret's name, as a source or group declares it: 1 to
   * 64 letters and digits starting with a letter.
   * @returns The value, or `undefined` when nothing is stored under the
   * name; the live world treats an empty value as missing. Rejects when the
   * store cannot be read. A store may reject a name that is not a secret's
   * name, as `userSecrets` does.
   */
  read(name: string): Promise<string | undefined>;

  /**
   * How a person stores a secret in this store, as a sentence for the
   * failure a missing one causes: the command to run, never a value.
   *
   * @param name - The missing secret's name.
   * @returns One sentence a person can follow to store the secret, such as
   * the command to pipe it into; it never contains a value. The live world
   * appends it to the failure for a missing secret.
   */
  howToStore(name: string): string;
}

/**
 * A store that holds nothing, for a host or run that must not use the user's
 * store. It reads no file or environment. Every name reads as missing, so a
 * source, feed or action group declaring a secret fails as it does when the
 * secret is not stored.
 *
 * @example
 * ```ts
 * const world = liveWorld({ secrets: noSecrets });
 * ```
 *
 * @public
 */
export const noSecrets: SecretStore = {
  read: () => Promise.resolve(undefined),
  howToStore: () => "This host was started with no secret store, so no secret is stored.",
};

/**
 * Why a world could not fetch a source, connect a feed or perform a run: a
 * secret it declares is not stored, or is stored empty.
 *
 * A world rejects with this, rather than a plain error, so the deck can
 * tell a missing secret from any other failure and report which one on a
 * source's or feed's reading. A run refused this way fails like any other:
 * its expected change is dropped and the deck logs its message, since a
 * run's refusal goes on no reading. Its message names the secret and says
 * how to store it; like {@link MissingSecret}, it never holds a value.
 *
 * @public
 */
export class MissingSecretError extends Error {
  /** The secret that is missing, and how a person stores it: the value a source's or feed's reading carries as its `missingSecret`. */
  readonly missingSecret: MissingSecret;

  /**
   * Makes the refusal a world rejects with. Its message names `declaredBy`
   * and the secret, then appends `missingSecret.howToStore`. The caller owes a
   * sentence that never contains a value: it goes on the source's or
   * feed's reading, which a key may draw, and into the deck's log. The live
   * world passes what {@link SecretStore.howToStore} returned for the name;
   * a stand-in world, such as the test deck, passes its own.
   *
   * @param declaredBy - The name of the source or feed that declares the
   * secret, or of the action whose group declares it, as the message names
   * it.
   * @param missingSecret - The secret's name, and how a person stores it.
   */
  constructor(declaredBy: string, missingSecret: MissingSecret) {
    super(`${declaredBy} needs the secret ${JSON.stringify(missingSecret.name)}, which is not stored. ${missingSecret.howToStore}`);
    this.name = "MissingSecretError";
    this.missingSecret = { name: missingSecret.name, howToStore: missingSecret.howToStore };
  }
}
