/**
 * The user project's deck, as the dev server exposes it to the page.
 *
 * `liquideck:deck` is not a real package: the dev server (`cli.ts`) aliases
 * it to the deck module path it was started with, so the bootstrap can
 * import the project's deck without knowing where it lives. The module's
 * default export must be a `Deck`, from `defineDeck`.
 */
declare module "liquideck:deck" {
  import type { Deck } from "@liquideck/core";

  const deck: Deck;
  export default deck;
}
