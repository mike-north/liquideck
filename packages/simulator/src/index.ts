/**
 * The LiquiDeck simulator: a Stream Deck in the browser.
 *
 * It is not a library. User projects reach it through the
 * `liquideck-simulator` command only: the command serves the package's own
 * page for a project's deck module, in the live world, with the deck's
 * sources reading the user's secrets through the dev server, or, given
 * `--no-secrets`, an empty store that leaves the user's own unopened, so
 * the deck shows what it shows when a secret is missing. The page hosts
 * the deck with the plugin's own surface on the emulated Stream Deck app
 * from `@liquideck/stream-deck-app`, so it shows what the device does: the
 * install, page requests and their flips, swipes that wrap, and each
 * control showing the image the app took for it. Pages change as on the
 * device, by swiping the strip or the page arrows, or by a key that shows a
 * page; the page marked is the one the device shows. The viewer is a
 * runtime surface, not a test tool: it depends on `@liquideck/core` and
 * `@liquideck/stream-deck-app`, never on `@liquideck/testing`, which is
 * where a test gets its recording world.
 *
 * The package therefore exports nothing: its modules are internal, and its
 * public API report is empty on purpose, as the plugin's is.
 *
 * @packageDocumentation
 */

export {};
