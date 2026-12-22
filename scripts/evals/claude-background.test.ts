/** Sealed print sessions must join permitted background work without changing their input or reader policy. */
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, it } from "vitest";

import { agentSessionEnv, runClaude, sessionEnv } from "./claude.ts";
import { runPaths } from "./run-dir.ts";

/** Synthetic children live in a temporary directory, never in the checkout other tests copy or scan, and never resolve the installed Claude executable. */
const temporary: string[] = [];

/** A fake print child models the documented idle cutoff, including a successful parent and lost background artifact. */
async function fakePrint() {
  const dir = await mkdtemp(join(tmpdir(), "fake-print-"));
  temporary.push(dir);
  const binary = join(dir, "claude");
  await writeFile(binary, `#!${process.execPath}
import { writeFileSync } from 'node:fs';
let input = '';
process.stdin.setEncoding('utf8').on('data', chunk => { input += chunk; });
process.stdin.on('end', () => {
  const emit = message => process.stdout.write(JSON.stringify(message) + '\\n');
  const noTasks = process.argv.includes('--no-tasks');
  emit({type:'result', result:'still building', total_cost_usd:1.25, is_error:false});
  if (!noTasks) emit({type:'system', subtype:'task_started', task_id:'background-sentinel'});
  setImmediate(() => {
    if (!noTasks && process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS !== '0') {
      emit({type:'system', subtype:'task_updated', task_id:'background-sentinel', patch:{status:'killed', end_time:600000}});
      emit({type:'system', subtype:'task_notification', task_id:'background-sentinel', status:'stopped', summary:'background sentinel'});
      emit({type:'system', subtype:'background_tasks_changed', tasks:[]});
      return;
    }
    writeFileSync('finished.json', JSON.stringify({input, args:process.argv.slice(2)}));
    if (!noTasks) emit({type:'system', subtype:'task_notification', task_id:'background-sentinel', status:'completed'});
    emit({type:'result', result:'finished', total_cost_usd:2.5, is_error:false});
  });
});
`);
  await chmod(binary, 0o700);
  return { dir, paths: runPaths(dir) };
}

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

it.each([undefined, "600000", "1", ""])("joins background output despite inherited ceiling %s and preserves closed-stdin bytes and argv", async (ceiling) => {
  const { dir, paths } = await fakePrint();
  const from = { PATH: dir, ANTHROPIC_API_KEY: "sentinel-never-used", ...(ceiling === undefined ? {} : { CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: ceiling }) };
  const env = agentSessionEnv(paths, from);
  // Resolve only the synthetic executable, even if a developer installs Claude beside Node.
  env["PATH"] = dir;
  const input = "literal sentence\n\"quotes\" $HOME `untouched` ü\n";
  const args = ["-p", "--output-format", "stream-json", "--resume", "same-session"];
  const lines: string[] = [];
  const output = await runClaude(args, { cwd: dir, env, input, onLine: (line) => { lines.push(line); return true; } });
  expect(output.code).toBe(0);
  expect(output.stdout).not.toContain('"status":"stopped"');
  expect(JSON.parse(await readFile(join(dir, "finished.json"), "utf8"))).toEqual({ input, args });
  expect(lines.join("\n") + "\n").toBe(output.stdout);
  expect(output.stdout).toContain('"status":"completed"');
  expect(output.stdout).toContain('"total_cost_usd":1.25');
  expect(output.stdout).toContain('"total_cost_usd":2.5');
  expect(env["CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS"]).toBe("0");
  expect(sessionEnv(paths.readerConfig, paths.readerHome, from)["CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS"]).toBeUndefined();
});

it("plants the successful-parent idle-cutoff negative without the subject wait policy", async () => {
  const { dir, paths } = await fakePrint();
  const env = sessionEnv(paths.agentConfig, paths.agentHome, { PATH: dir, ANTHROPIC_API_KEY: "sentinel-never-used" });
  env["PATH"] = dir;
  const output = await runClaude(["-p"], { cwd: dir, env, input: "unchanged sentence" });
  expect(output.code).toBe(0);
  expect(output.stdout).toContain('"result":"still building"');
  expect(output.stdout).toContain('"status":"stopped"');
  expect(output.stdout).toContain('"patch":{"status":"killed"');
  expect(output.stdout).toContain('"tasks":[]');
  await expect(readFile(join(dir, "finished.json"))).rejects.toThrow(/ENOENT/);
});

it("allows a print child without background tasks to finish normally", async () => {
  const { dir, paths } = await fakePrint();
  const output = await runClaude(["-p", "--no-tasks"], { cwd: dir, env: { ...agentSessionEnv(paths, { PATH: dir, ANTHROPIC_API_KEY: "sentinel-never-used" }), PATH: dir }, input: "no tasks" });
  expect(output.code).toBe(0);
  expect(output.stdout).not.toContain('"task_id"');
  expect(JSON.parse(await readFile(join(dir, "finished.json"), "utf8"))).toEqual({ input: "no tasks", args: ["-p", "--no-tasks"] });
});

/**
 * Regression: a fake print child once lived inside scripts/evals, so another
 * test copying that directory could find it mid-removal and fail (ENOENT).
 * Scratch children must stay outside every directory the other tests read.
 */
it("keeps its scratch children outside the checkout's scripts", async () => {
  const { dir } = await fakePrint();
  expect(dir.startsWith(`${import.meta.dirname}/`)).toBe(false);
  expect(dir.startsWith(`${tmpdir()}/`)).toBe(true);
});
