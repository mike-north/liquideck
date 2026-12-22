/**
 * The `liquideck-plugin` command, run as a user runs it: a subprocess of the
 * built `dist/cli.js` in a temporary project. A deck that cannot be built, a
 * missing module and a usage mistake must each say so and exit with a status
 * that is not 0, because the user's agent takes exit 0 as "the change is
 * running". The command also leaves no `logs/` folder behind, which the
 * Stream Deck SDK writes when it is loaded.
 *
 * @see https://nodejs.org/api/util.html#utilparseargsconfig for how the command reads its arguments
 * @see ../../../deck-kit/skills/tell-the-user/SKILL.md for what the agent does with each exit code
 */
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useTemporaryHome } from "./temporary-home.js";

useTemporaryHome();

/** The built command, which the package's `build` writes before its tests run. */
const CLI = fileURLToPath(new URL("../dist/cli.js", import.meta.url));

/** Core as a project's own install provides it. */
const CORE = fileURLToPath(new URL("../../core/", import.meta.url));

let project: string;

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), "liquideck-plugin-cli-"));
  await mkdir(join(project, "node_modules", "@liquideck"), { recursive: true });
  await symlink(CORE, join(project, "node_modules", "@liquideck", "core"), "dir");
});

afterEach(async () => {
  await rm(project, { recursive: true, force: true });
});

/** Run the command in the project to its end. */
function run(...args: readonly string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: project });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({ code, stdout, stderr });
    });
  });
}

describe("liquideck-plugin with a deck it cannot build", () => {
  it.each([
    { command: "pack", fault: "a syntax error", source: "const x = ;", says: "deck.ts" },
    { command: "push", fault: "a syntax error", source: "const x = ;", says: "deck.ts" },
    { command: "pack", fault: "a module that throws", source: "throw new Error(\"boom\");\nexport default {};", says: "boom" },
    { command: "push", fault: "a module that throws", source: "throw new Error(\"boom\");\nexport default {};", says: "boom" },
    { command: "pack", fault: "no default export", source: "export const a = 1;", says: "default" },
    { command: "push", fault: "no default export", source: "export const a = 1;", says: "default" },
  ])("$command reports $fault and exits 1", async ({ command, source, says }) => {
    await writeFile(join(project, "deck.ts"), source);
    const result = await run(command, "deck.ts");
    expect(result.stderr).toContain(says);
    expect(result.stdout).toBe("");
    expect(result.code).toBe(1);
    expect(await readdir(project)).not.toContain("logs");
  });

  it("prints an error's causes, and none of its other properties", async () => {
    await writeFile(join(project, "deck.ts"), 'throw Object.assign(new Error("outer", { cause: new Error("inner") }), { authorization: "sentinel-credential" });\nexport default {};');
    const result = await run("pack", "deck.ts");
    expect(result.stderr).toContain("outer");
    expect(result.stderr).toContain("Caused by: Error: inner");
    expect(result.stderr).not.toContain("sentinel-credential");
    expect(result.code).toBe(1);
  });

  it.each(["pack", "push"])("%s names a module that is not there and exits 1", async (command) => {
    const result = await run(command, "nope.ts");
        expect(result.stderr).toContain("nope.ts");
    expect(result.code).toBe(1);
    expect(await readdir(project)).not.toContain("logs");
  });
});

describe("liquideck-plugin pack", () => {
  it("packs a deck module named without its extension, and exits 0", async () => {
    await writeFile(join(project, "deck.ts"), 'import { defineDeck, page, STREAM_DECK_PLUS_XL } from "@liquideck/core";\nexport default defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("Home", [])] });\n');
    const result = await run("pack", "deck");
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("To put it on the deck:");
    expect(result.code).toBe(0);
    expect((await stat(join(project, "dist", "com.liquideck.plugin.streamDeckPlugin"))).size).toBeGreaterThan(0);
  }, 30_000);
});

describe("liquideck-plugin arguments", () => {
  it.each(["--help", "-h"])("%s prints the usage and exits 0", async (flag) => {
    const result = await run(flag);
    expect(result.stdout).toContain("Usage: liquideck-plugin pack <deck-module>");
    expect(result.stderr).toBe("");
    expect(result.code).toBe(0);
  });

  it.each([
    { args: [], complaint: "No command was given." },
    { args: ["install", "deck.ts"], complaint: "Unknown command \"install\"." },
    { args: ["pack"], complaint: "No deck module was given." },
    { args: ["pack", "a.ts", "b.ts"], complaint: "Expected one deck module" },
    { args: ["pack", "deck.ts", "--bogus"], complaint: "--bogus" },
    { args: ["pack", "deck.ts", "--timeout", "3"], complaint: "--timeout is for push only." },
    { args: ["push", "deck.ts", "--name", "Work"], complaint: "--name is for pack only." },
    { args: ["push", "deck.ts", "--timeout", "0"], complaint: "--timeout must be a positive number of seconds." },
  ])("refuses $args with a usage mistake, exit 2", async ({ args, complaint }) => {
    const result = await run(...args);
    expect(result.stderr).toContain(complaint);
    expect(result.stderr).toContain("Usage: liquideck-plugin");
    expect(result.code).toBe(2);
    expect(await readdir(project)).toEqual(["node_modules"]);
  });
});
