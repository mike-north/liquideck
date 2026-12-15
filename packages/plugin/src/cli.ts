#!/usr/bin/env node
/**
 * The user-project command: pack the installed shell once, then push changed
 * deck builds to it. Pack alone accepts a profile name; push alone accepts an
 * acknowledgement timeout. Neither command installs or restarts the app.
 */

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

// Keep failure as the default before loading command code. A process-level
// exception listener can suppress Node's usual failure exit on a rejected command.
process.exitCode = 1;

/** The accepted command lines and the exit codes callers can act on. */
const USAGE = [
  "Usage: liquideck-plugin pack <deck-module> [--out <dir>] [--name <profile>]",
  "       liquideck-plugin push <deck-module> [--out <dir>] [--timeout <s>]",
  "  deck-module: a module whose default export is a deck made by defineDeck, e.g. src/deck.ts",
  "  --out:    where to write the plugin (default: dist)",
  "  --name:   the name of the profile the plugin installs (default: the name in package.json)",
  "  pack exit codes: 0 packed, 1 failed, 2 invalid usage, 3 output is busy or its claim needs attention",
  "  push exit codes: 0 running, 1 refused (follow the printed advice) or failed, 2 no answer or invalid usage, 3 output is busy or its claim needs attention",
].join("\n");

/** Publication reuses a surviving hash folder, so its generated files are rewritten after removal. */
const GENERATED_FILE_RECOVERY = "If the error names a missing generated file under live/, delete that build's folder so push can write it again.";

/** The plugin log can supply context beyond the shell's acknowledgement. */
const PUSH_REFUSAL_RECOVERY = "Check the LiquiDeck plugin log, fix the cause, then push again.";

/** Keep diagnostic lines readable without giving them the layout of CLI-generated instructions. */
function quoteDiagnostic(message: string): string {
  const lines = message.replaceAll("\r\n", "\n").split("\n");
  // Escape terminal controls and Unicode line separators before adding the visible quote prefix.
  return lines.map(line => "  | " + line.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, char => char === "\t"
    ? char
    : "\\u{" + (char.codePointAt(0) ?? 0).toString(16) + "}")).join("\n");
}

/** The `name` from the current directory's `package.json`, if there is one. */
async function projectName(): Promise<string | undefined> {
  try {
    const manifest = JSON.parse(await readFile(resolve("package.json"), "utf8")) as { name?: unknown };
    return typeof manifest.name === "string" ? manifest.name : undefined;
  } catch {
    return undefined;
  }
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
    },
  });
} catch (error) {
  console.error(`${error instanceof Error ? error.message : String(error)}\n${USAGE}`);
  process.exit(2);
}

const { values, positionals } = parsed;
const [command, deckModule] = positionals;
if ((command !== "pack" && command !== "push") || deckModule === undefined || (command === "push" && values.name !== undefined) || (command === "pack" && values.timeout !== undefined)) {
  console.error(USAGE);
  process.exit(2);
}

const profileName = values.name ?? (await projectName()) ?? "LiquiDeck";
const modulePath = resolve(deckModule);
const outDir = resolve(values.out);

if (command === "push") {
  const timeout = Number(values.timeout ?? "10");
  if (!Number.isFinite(timeout) || timeout <= 0) {
    console.error("--timeout must be a positive number of seconds.");
    process.exit(2);
  }
  const { pushDeck } = await import("./live/push.js");
  const result = await pushDeck({ deckModule: modulePath, outDir, profileName, timeoutMs: timeout * 1000 });
  if (result.code === 0) {
    console.log(result.message);
  } else if (result.code === 1) {
    const output = [result.message === "" ? "The shell refused this build." : quoteDiagnostic(result.message)];
    if (result.installSteps !== undefined) output.push("Install recovery", result.installSteps);
    else if (!result.hasBuildRepairAdvice) {
      if (result.note !== undefined) output.push(result.note);
      else if (result.message !== "") output.push(GENERATED_FILE_RECOVERY);
      output.push(PUSH_REFUSAL_RECOVERY);
    }
    console.error(output.join("\n"));
  } else {
    console.error(result.message);
  }
  process.exitCode = result.code;
} else {
  const { PackBusyError, packDeck } = await import("./pack/pack-deck.js");
  try {
    const result = await packDeck({ deckModule: modulePath, outDir, profileName });
    console.log(`Plugin:  ${result.pluginFile}`);
    console.log(`Profile: ${profileName} (installs with the plugin)`);
    console.log("");
    console.log("To put it on the deck:");
    console.log(`  open "${result.pluginFile}"    # then click Install`);
    process.exitCode = 0;
  } catch (error) {
    if (!(error instanceof PackBusyError)) throw error;
    console.error(error.message);
    process.exitCode = 3;
  }
}
