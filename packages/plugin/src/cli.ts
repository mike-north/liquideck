#!/usr/bin/env node
/**
 * The user-project command: pack the installed shell once, then push changed
 * deck builds to it. Pack alone accepts a profile name; push alone accepts an
 * acknowledgement timeout. Neither command installs or restarts the app.
 *
 * Exits 0 only when the command did what it was asked, or after `--help`; 1
 * when the deck could not be built or, for a push, was refused; 2 for a usage
 * mistake, or a push no shell answered; 3 when another push is busy.
 */

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

import { pushDeck } from "./live/push.js";

import { packDeck } from "./pack/pack-deck.js";

const USAGE = [
  "Usage: liquideck-plugin pack <deck-module> [--out <dir>] [--name <profile>]",
  "       liquideck-plugin push <deck-module> [--out <dir>] [--timeout <s>]",
  "  deck-module: a module whose default export is a deck made by defineDeck, e.g. src/deck.ts",
  "  --out:    where to write the plugin (default: dist)",
  "  --name:   the name of the profile the plugin installs (default: the name in package.json)",
  "  -h, --help: show this help",
  "  pack exit codes: 0 packed, 1 the deck could not be built, 2 a usage mistake",
  "  push exit codes: 0 running, 1 the deck could not be built or was refused (follow the printed advice), 2 no answer, 3 another push is busy",
].join("\n");

/** The `name` from the current directory's `package.json`, if there is one. */
async function projectName(): Promise<string | undefined> {
  try {
    const manifest = JSON.parse(await readFile(resolve("package.json"), "utf8")) as { name?: unknown };
    return typeof manifest.name === "string" ? manifest.name : undefined;
  } catch {
    return undefined;
  }
}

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
      out: { type: "string", default: "dist" },
      name: { type: "string" },
      timeout: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
} catch (error: unknown) {
  misuse(error instanceof Error ? error.message : String(error));
}
const { values, positionals } = parsed;

if (values.help === true) {
  console.log(USAGE);
  process.exit(0);
}
const [command, deckModule, ...extra] = positionals;
if (command === undefined) misuse("No command was given.");
if (command !== "pack" && command !== "push") misuse(`Unknown command "${command}".`);
if (deckModule === undefined) misuse("No deck module was given.");
if (extra.length > 0) misuse(`Expected one deck module, got ${String(positionals.length - 1)}.`);
if (command === "push" && values.name !== undefined) misuse("--name is for pack only.");
if (command === "pack" && values.timeout !== undefined) misuse("--timeout is for push only.");

const profileName = values.name ?? (await projectName()) ?? "LiquiDeck";
const modulePath = resolve(deckModule);
const outDir = resolve(values.out);

/**
 * What a failure tells the user. esbuild's message already names each file
 * and line; any other error is printed as its stack and those of its causes.
 * Other properties stay out, since an error can carry a request's
 * credentials or a command's output.
 */
function report(error: unknown): string {
  if (error instanceof Error && "errors" in error && "warnings" in error) return error.message;
  const lines: string[] = [];
  const seen = new Set<Error>();
  let cause: unknown = error;
  while (cause instanceof Error && !seen.has(cause)) {
    seen.add(cause);
    lines.push(cause.stack ?? cause.message);
    cause = cause.cause;
  }
  if (typeof cause === "string") lines.push(cause);
  if (lines.length === 0) lines.push("The deck failed with something that is not an error.");
  return lines.join("\nCaused by: ");
}

/** Run `pack`: write the installable and print how to install it. */
async function pack(): Promise<void> {
  const result = await packDeck({ deckModule: modulePath, outDir, profileName });
  console.log(`Plugin:  ${result.pluginFile}`);
  console.log(`Profile: ${profileName} (installs with the plugin)`);
  console.log("");
  console.log("To put it on the deck:");
  console.log(`  open "${result.pluginFile}"    # then click Install`);
}

/** Run `push`: deliver the build, and exit with the shell's answer. */
async function push(timeoutMs: number): Promise<void> {
  const result = await pushDeck({ deckModule: modulePath, outDir, profileName, timeoutMs });
  if (result.code === 0) console.log(result.message);
  else console.error(result.message);
  process.exitCode = result.code;
}

const timeout = Number(values.timeout ?? "10");
if (!Number.isFinite(timeout) || timeout <= 0) misuse("--timeout must be a positive number of seconds.");

try {
  await (command === "pack" ? pack() : push(timeout * 1000));
} catch (error: unknown) {
  console.error(report(error));
  console.error(command === "pack"
    ? "\nThe deck was not packed. Do not install a plugin that is already in the output folder."
    : "\nThe push did not finish, so this change is not confirmed running.");
  process.exitCode = 1;
}
