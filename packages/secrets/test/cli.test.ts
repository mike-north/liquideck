/**
 * The `liquideck-secrets` command, run as a user runs it: a value piped in,
 * the name as its one argument. It stores the value in the user's store
 * and says so by name, never printing the value; it refuses a value that
 * is empty or more than one line, a name that is not a secret's name, and
 * any other usage. It runs in the environment the plugin has, a bare
 * `PATH` and a home folder, which here is a temporary one, and the value is
 * a sentinel. Needs the package built, like every test that runs a
 * workspace bin.
 */
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const CLI = fileURLToPath(new URL("../dist/cli.js", import.meta.url));

/** A value no real secret looks like. */
const SENTINEL = "sentinel-a7e2-not-a-real-key";

let home: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "liquideck-home-"));
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

/** Run the command with `input` piped to it, in the plugin's bare environment with the temporary home folder. */
function secrets(args: readonly string[], input: string): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: home }, cwd: home });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({ code, stdout, stderr });
    });
    child.stdin.end(input);
  });
}

describe("liquideck-secrets set", () => {
  it("stores the value piped in and names what it stored, without printing the value", async () => {
    const result = await secrets(["set", "mactsApiKey"], `${SENTINEL}\n`);

    expect(result).toEqual({
      code: 0,
      stdout: "Stored the secret mactsApiKey. A deck whose source declares it reads it from the next refresh.\n",
      stderr: "",
    });
    // The CLI publishes under the current exact-name identity for mactsApiKey.
    expect(await readFile(join(home, ".config", "liquideck", "secrets", "v1-6d616374734170694b6579"), "utf8")).toBe(`${SENTINEL}\n`);
  });

  it("refuses an empty value or one of more than one line, and never echoes it", async () => {
    const empty = await secrets(["set", "mactsApiKey"], "");
    expect(empty.code).toBe(1);
    expect(empty.stderr).toBe("secrets: The value for mactsApiKey is empty; nothing was stored.\n");

    const twoLines = await secrets(["set", "mactsApiKey"], `${SENTINEL}\nsecond\n`);
    expect(twoLines.code).toBe(1);
    expect(twoLines.stdout + twoLines.stderr).not.toContain(SENTINEL);
  });

  it("refuses a name that is not a secret's name", async () => {
    const result = await secrets(["set", "../escape"], SENTINEL);
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/is not a secret's name/);
    expect(result.stderr).not.toContain(SENTINEL);
  });

  it("prints usage for anything but `set` and one name", async () => {
    for (const args of [[], ["get", "mactsApiKey"], ["set"], ["set", "mactsApiKey", SENTINEL]]) {
      const result = await secrets(args, "");
      expect(result.code, args.join(" ")).toBe(2);
      expect(result.stderr).toMatch(/^Usage: pbpaste \| liquideck-secrets set <name>/);
    }
  });
});
