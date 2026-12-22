/** A host must identify the store that protects its mount's logs. */
import { liveWorld, mountDeck, noSecrets, type Deck } from "../../src/index.js";

/** Worlds supply the store; mounts must not name a separate one. */
export function mountWithStore(deck: Deck): void {
  const world = liveWorld({ secrets: noSecrets });
  mountDeck(deck, { at: new Date(0), world });
  // @ts-expect-error A mount has no separate secret store.
  mountDeck(deck, { at: new Date(0), world, secrets: noSecrets });
  // @ts-expect-error A live world must name its store.
  liveWorld();
}
