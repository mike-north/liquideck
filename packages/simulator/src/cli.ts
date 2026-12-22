#!/usr/bin/env node
/**
 * The `liquideck-simulator` command: serve the simulator for a user project.
 *
 * Usage: `liquideck-simulator [--no-secrets] <deck-module>`, where the
 * argument is the path, relative to the current directory, of a module whose
 * default export is a `Deck`, from `defineDeck`. The command starts the dev
 * server for that module and opens an isolated Chrome preview that can read
 * the user's store. `--no-secrets` opens the default browser with an empty
 * store, so the user's store is never opened.
 *
 * Exits 0 after `--help`; 1 when the deck module is missing; 2 for a usage
 * mistake. Otherwise it runs until stopped.
 */

import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { userSecrets } from "@liquideck/secrets";

import { disabledSecrets } from "./dev-secrets.js";
import { MissingDeckModuleError, startDevServer } from "./dev-server.js";
import { openPreview } from "./open-preview.js";

/** What `--help` prints, and what a usage mistake is followed by. */
const USAGE = `Usage: liquideck-simulator [--no-secrets] <deck-module>

Serve a deck in an isolated Google Chrome simulator window.

Arguments:
  deck-module    a module whose default export is a Deck, e.g. src/deck.ts

Options:
  --no-secrets   run with an empty secret store: the deck's sources read no
                 secret, so it shows what it shows when one is missing, and
                 your own store (~/.config/liquideck/secrets) is never opened.
                 This preview opens in your default browser.
  -h, --help     show this help`;

/** Print a usage mistake and the usage, and exit with the usage-mistake status. */
function misuse(message: string): never {
  console.error(`${message}\n\n${USAGE}`);
  process.exit(2);
}

let parsed;
try {
  parsed = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      "no-secrets": { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
} catch (error: unknown) {
  misuse(error instanceof Error ? error.message : String(error));
}

if (parsed.values.help === true) {
  console.log(USAGE);
  process.exit(0);
}
const [deckPath, ...extra] = parsed.positionals;
if (deckPath === undefined) misuse("No deck module was given.");
if (extra.length > 0) misuse(`Expected one deck module, got ${String(parsed.positionals.length)}.`);
try {
  await startDevServer({
    deckModule: resolve(deckPath),
    secretStore: parsed.values["no-secrets"] === true ? disabledSecrets : userSecrets,
    open: openPreview,
  });
} catch (error: unknown) {
  if (!(error instanceof MissingDeckModuleError)) throw error;
  console.error(error.message);
  process.exit(1);
}
