/** Executable identity belongs to the runner; choosing a pin must not alter the reader instrument. */
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, expect, it, vi } from "vitest";

import { readerArgs, runClaude, sessionEnv } from "./claude.ts";
import { dispatchReader } from "./judge.ts";
import { runPaths } from "./run-dir.ts";
import { OBSERVER_CWD } from "./subject-end.ts";

/** Synthetic binaries remain in the checkout and cannot resolve a real model command. */
const temporary: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(temporary.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** macOS injects its own CoreFoundation encoding variable; the echo excludes only that OS-owned value.
 * A local Node child echoes the exact process inputs and leaves one unmistakable execution marker. */
async function fixture() {
  await mkdir(join(OBSERVER_CWD, "temp"), { recursive: true });
  const dir = await mkdtemp(join(OBSERVER_CWD, "temp", "executable-pin-")); temporary.push(dir);
  const bytes = `#!${process.execPath}\nimport { writeFileSync } from 'node:fs';\nlet input = '';\nprocess.stdin.setEncoding('utf8').on('data', chunk => { input += chunk; });\nprocess.stdin.on('end', () => { writeFileSync(${JSON.stringify(join(dir, 'executed'))}, 'synthetic only'); const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== '__CF_USER_TEXT_ENCODING')); process.stdout.write(JSON.stringify({args: process.argv.slice(2), env, input, executable: process.argv[1]})); });\n`;
  const path = join(dir, "pinned-reader");
  await writeFile(path, bytes); await chmod(path, 0o700);
  // The fallback command is synthetic too; the pin must select the distinct named binary.
  await writeFile(join(dir, "claude"), bytes); await chmod(join(dir, "claude"), 0o700);
  return { dir, executable: { path, sha256: createHash("sha256").update(bytes).digest("hex") } };
}

it("spawns the exact absolute pinned executable with byte-identical argv, environment and stdin", async () => {
  const { dir, executable } = await fixture();
  const paths = runPaths(join(dir, "run"));
  const schema = { type: "object", properties: { answer: { type: "string" } }, required: ["answer"] };
  const scope = { project: paths.project, pluginDir: join(paths.reader, "plugin"), contextSha256: "1".repeat(64) };
  const args = readerArgs(paths, "synthetic-model", schema, "/synthetic/supervisor", scope);
  const env = { ...sessionEnv(paths.readerConfig, paths.readerHome, { PATH: dir, ANTHROPIC_API_KEY: "synthetic-only", LANG: "en_US.UTF-8" }), PATH: dir, CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" };
  const input = 'literal $HOME `bytes` ü\n';
  const output = await runClaude(args, { cwd: dir, env, input, executable });
  expect(output.code).toBe(0);
  expect(JSON.parse(output.stdout)).toEqual({ args, env, input, executable: executable.path });
  expect(await readFile(join(dir, "executed"), "utf8")).toBe("synthetic only");
});

it("retains the unpinned claude command behavior", async () => {
  const { dir } = await fixture();
  const env = { PATH: dir };
  const output = await runClaude(["-p", "sentinel"], { cwd: dir, env, input: "unchanged" });
  expect(output.code).toBe(0);
  expect(JSON.parse(output.stdout)).toEqual({ args: ["-p", "sentinel"], env, input: "unchanged", executable: join(dir, "claude") });
});

it.each(["digest", "relative"])("rejects a %s pin before executing either synthetic command", async (failure) => {
  const { dir, executable } = await fixture();
  const pin = failure === "digest" ? { ...executable, sha256: "0".repeat(64) } : { ...executable, path: "pinned-reader" };
  await expect(runClaude([], { cwd: dir, env: { PATH: dir }, input: "unused", executable: pin })).rejects.toThrow(/executable.*(?:sha|digest|absolute)/i);
  await expect(readFile(join(dir, "executed"))).rejects.toThrow(/ENOENT/);
});

it.each([false, true])("reader pin mismatch precedes mkdir/attempts and preserves retained evidence (existing reader %s)", async (existing) => {
  const { dir, executable } = await fixture();
  const paths = runPaths(join(dir, "run")); await mkdir(paths.dir);
  await writeFile(paths.record, "{}");
  if (existing) { await mkdir(paths.reader); await writeFile(join(paths.reader, "result.json"), "retained evidence"); }
  const before = await readdir(paths.dir);
  vi.stubEnv("CLAUDE_CODE_OAUTH_TOKEN", "synthetic-only");
  vi.stubEnv("ANTHROPIC_API_KEY", "synthetic-only");
  // Even a fallback launch can only find the synthetic command if admission is broken.
  vi.stubEnv("PATH", dir);
  await expect(dispatchReader(paths, "synthetic-model", "questions", {}, undefined, { executable: { ...executable, sha256: "0".repeat(64) } })).rejects.toThrow(/executable.*(?:sha|digest)/i);
  expect(await readdir(paths.dir)).toEqual(before);
  if (existing) {
    expect(await readdir(paths.reader)).toEqual(["result.json"]);
    expect(await readFile(join(paths.reader, "result.json"), "utf8")).toBe("retained evidence");
  }
  await expect(readFile(join(dir, "executed"))).rejects.toThrow(/ENOENT/);
});
