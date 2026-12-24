/** Registration validation shared by mounted decks and framework test serving, without discovering data. */
import { deckSpec, type Deck } from "./layout.js";
import { sourceInternals } from "./source.js";
import type { KeptSource, Source } from "./types.js";

/**
 * Refuse an encountered obligation absent from the deck's explicit loading list.
 * @internal
 */
export function assertListedDue(listed: readonly KeptSource<unknown>[], source: Source<unknown>): void {
  const definition = sourceInternals(source);
  if (definition.kind === "kept" && definition.due !== undefined && !listed.some(entry => entry === source)) {
    throw new Error(`${source.name} has due work but is not listed in the deck's dueSources.`);
  }
}

/**
 * Check due-source registration before serving source data outside
 * {@link mountDeck}. A host that supplies data itself, such as
 * `@liquideck/testing`, calls this before installing initial or later data.
 * A kept source with `due` must be the same source object listed in the
 * deck's `dueSources` in {@link DeckSpec}; other sources need no registration.
 * Checks membership only: does not load data, claim a source name or
 * validate the rest of the list.
 *
 * @param deck - The deck whose host is serving the data.
 * @param source - The source whose data the host is about to serve.
 * @throws Error naming the source and saying it has due work but is not
 * listed in the deck's `dueSources`, when that registration is absent.
 * @throws TypeError when the deck was not made by `defineDeck`, or the
 * source was not made by `defineSource`, `defineFeed` or `defineKeptSource`.
 *
 * @public
 */
export function assertDueSourceRegistration(deck: Deck, source: Source<unknown>): void {
  assertListedDue(deckSpec(deck).dueSources ?? [], source);
}
