/**
 * The `liquideck-simulator` command, run as a user runs it: a subprocess of
 * the built `dist/cli.js` against a deck module, with `HOME` pointed at a
 * temporary home that holds stores written for the test. `--no-secrets`
 * must run the deck on an empty store, so every secret reads as not stored
 * and the user's own store is never opened: the home holds a sentinel under
 * one secret and, under another, a directory where the file should be, which
 * the real store fails to read. A run that opened the store would serve the
 * sentinel or answer 500; the run with the option answers 404 for both and
 * serves no byte of the sentinel. A headless run with the real store still
 * refuses a client without the private launch credential.
 *
 * @see https://nodejs.org/api/util.html#utilparseargsconfig — how the command reads its arguments
 */
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/** The built command, which the package's `build` writes before its tests run. */
const CLI = fileURLToPath(new URL("../dist/cli.js", import.meta.url));

/** A value no file can already hold. */
const SENTINEL = `sentinel-${randomUUID()}`;

/** Current-format filenames for seeding the readable and unreadable store entries. */
function filename(name: string): string {
  return `v1-${Buffer.from(name, "ascii").toString("hex")}`;
}

/** What a finished or running command has printed and how it ended. */
interface Run {
  readonly stdout: () => string;
  readonly stderr: () => string;
  /** Resolves with the exit status once the command exits. */
  readonly exited: Promise<number | null>;
  stop(): void;
}

/** Start the command with these arguments, in a given home and working directory. */
function run(args: readonly string[], home: string, cwd: string): Run {
  const child = spawn(process.execPath, [CLI, ...args], {
    cwd,
    env: { PATH: process.env["PATH"] ?? "", HOME: home, BROWSER: "none", NO_COLOR: "1" },
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
  const exited = new Promise<number | null>((resolve) => child.on("close", resolve));
  return { stdout: () => stdout, stderr: () => stderr, exited, stop: () => child.kill("SIGTERM") };
}

/** Wait until the command prints the address it serves, and return it. */
async function served(command: Run): Promise<string> {
  for (let waited = 0; waited < 20_000; waited += 50) {
    const match = /http:\/\/127\.0\.0\.1:\d+/.exec(command.stdout());
    if (match !== null) return match[0];
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`The command never printed its address. stdout: ${command.stdout()} stderr: ${command.stderr()}`);
}

/** The route's answer for a secret, asked as the page asks. */
async function secretAt(origin: string, name: string): Promise<{ status: number; body: string }> {
  const response = await fetch(`${origin}/__liquideck/secrets/${name}`, { headers: { "Sec-Fetch-Site": "same-origin" } });
  return { status: response.status, body: await response.text() };
}

let home: string;
let project: string;
let running: Run | undefined;
/** Only successfully created roots belong to this test. */
const roots: string[] = [];

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "liquideck-home-"));
  roots.push(home);
  const store = join(home, ".config", "liquideck", "secrets");
  await mkdir(store, { recursive: true });
  await writeFile(join(store, filename("mactsApiKey")), `${SENTINEL}\n`);
  await mkdir(join(store, filename("trapped")));
  project = await mkdtemp(join(tmpdir(), "liquideck-project-"));
  roots.push(project);
  await writeFile(join(project, "deck.ts"), "export default { kind: \"deck\" };\n");
});

afterEach(async () => {
  try {
    running?.stop();
    await running?.exited;
  } finally {
    running = undefined;
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  }
});

describe("liquideck-simulator --no-secrets", () => {
  it("reads every secret as not stored and never opens the user's store", async () => {
    running = run(["--no-secrets", "deck.ts"], home, project);
    const origin = await served(running);

    for (const name of ["mactsApiKey", "trapped", "neverStored"]) {
      const answer = await secretAt(origin, name);
      expect(answer.status, name).toBe(404);
      expect(answer.body, name).toBe("The simulator was started with --no-secrets, so no secret is stored for this run.");
      expect(answer.body, name).not.toContain(SENTINEL);
    }
    expect(running.stdout() + running.stderr()).not.toContain(SENTINEL);
  }, 30_000);

  it("without the option, the printed URL leaves the store protected", async () => {
    running = run(["deck.ts"], home, project);
    const origin = await served(running);

    expect(await secretAt(origin, "mactsApiKey")).toEqual({ status: 403, body: "The simulator's page alone may ask for a secret." });
    expect((await secretAt(origin, "trapped")).status).toBe(403);
    expect(running.stdout() + running.stderr()).not.toContain(SENTINEL);
  }, 30_000);
});

describe("liquideck-simulator arguments", () => {
  it("--help prints the usage, naming --no-secrets, and exits 0", async () => {
    const command = run(["--help"], home, project);
    expect(await command.exited).toBe(0);
    expect(command.stdout()).toContain("Usage: liquideck-simulator [--no-secrets] <deck-module>");
    expect(command.stdout()).toContain("--no-secrets");
  });

  it.each([
    { args: [], complaint: "No deck module was given." },
    { args: ["--no-secrets"], complaint: "No deck module was given." },
    { args: ["--bogus", "deck.ts"], complaint: "--bogus" },
    { args: ["a.ts", "b.ts"], complaint: "Expected one deck module" },
  ])("refuses $args with a usage mistake, exit 2", async ({ args, complaint }) => {
    const command = run(args, home, project);
    expect(await command.exited).toBe(2);
    expect(command.stderr()).toContain(complaint);
    expect(command.stderr()).toContain("Usage: liquideck-simulator");
  });

  it.each(["deck", "deck.js", "folder"])("serves a deck module named %s, as Vite accepts it", async (name) => {
    await mkdir(join(project, "folder"));
    await writeFile(join(project, "folder", "index.ts"), "export default { kind: \"deck\" };\n");
    running = run(["--no-secrets", name], home, project);
    expect((await fetch(await served(running))).status).toBe(200);
  }, 30_000);

  it.each(["nope.ts", "notes", "deck.ts/nope.ts"])("refuses %s, where there is no deck module, exit 1, and serves nothing", async (name) => {
    await writeFile(join(project, "notes.md"), "not a module\n");
    const command = run(["--no-secrets", name], home, project);
    expect(await command.exited).toBe(1);
    expect(command.stderr()).toBe(`There is no deck module at ${join(await realpath(project), name)}.\n`);
    expect(command.stdout()).toBe("");
  });
});
