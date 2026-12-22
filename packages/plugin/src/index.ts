/**
 * The LiquiDeck Stream Deck plugin.
 *
 * This is the only package allowed to import the Elgato SDK. Its stable shell relays
 * frames and control inputs between the SDK and a worker per deck build.
 * The command packs the shell and profile once, and pushes rebuilt decks
 * from the project's live folder after that.
 *
 * Deck builds use the pinned TypeScript compiler to follow a reaction read's
 * declarations and dependencies. That evidence preserves unchanged readings
 * across pushes without tying them to unrelated entry effects. The compiler
 * loads lazily during pack or push, never on the installed plugin's start
 * path. Unavailable analysis leaves the deck build usable and starts affected
 * reactions fresh with a diagnostic when replacing a predecessor.
 *
 * It is not a library. User projects reach it through the `liquideck-plugin`
 * command only, and the Stream Deck app runs its bundled entry point. The
 * package therefore exports nothing: its modules are internal, and its
 * public API report is empty on purpose.
 *
 * @packageDocumentation
 */

export {};
