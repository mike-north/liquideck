/** Turn admission preserves prior evidence until launch, and turn finalization owns the child's evidence. */
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { runClaude } from "./claude.ts";
import { runPaths, TURN_CLAIM_PROTOCOL } from "./run-dir.ts";
import type { RunPaths, TurnRecord } from "./run-dir.ts";
import type { sandboxPlaces } from "./session-sandbox.ts";
import { assertCompletedSubject, assertScored, assertSubjectUnchanged, freezeSubject, OBSERVER_CWD, recordScored } from "./subject-end.ts";

/** Only synthetic environment values and launcher/sandbox stand-ins enter these tests. */
const isolated = vi.hoisted(() => {
  const from: NodeJS.ProcessEnv = {};
  return { from, launch: vi.fn<typeof runClaude>(), sandbox: vi.fn<typeof sandboxPlaces>() };
});

vi.mock("./claude.ts", async (original) => {
  const actual = await original<typeof import("./claude.ts")>();
  return { ...actual, agentSessionEnv: (paths: RunPaths) => actual.agentSessionEnv(paths, isolated.from), runClaude: isolated.launch };
});
vi.mock("./session-sandbox.ts", async (original) => ({ ...await original<typeof import("./session-sandbox.ts")>(), sandboxPlaces: isolated.sandbox }));
vi.mock("./run-dir.ts", async (original) => {
  const actual = await original<typeof import("./run-dir.ts")>();
  return { ...actual, runPaths: (dir: string) => ({ ...actual.runPaths(dir), agentTmp: join(dir, "agent-tmp") }) };
});

const temporary: string[] = [];
const originalArgv = process.argv;
const originalExitCode = process.exitCode;

/** The installed-project boundary of a fresh synthetic run, before any session starts. */
async function preparedSubject(): Promise<RunPaths> {
  const dir = await mkdtemp(join(tmpdir(), "turn-prerequisites-"));
  temporary.push(dir);
  const paths = runPaths(dir);
  await mkdir(paths.project);
  await writeFile(join(paths.project, "source.ts"), "// frozen synthetic project\n");
  await writeFile(paths.record, JSON.stringify({ scenario: "omnifocus-counts", arm: "jsx", commit: "sentinel-source", preparedAt: new Date().toISOString(), turnClaimProtocol: TURN_CLAIM_PROTOCOL, turns: [] }));
  isolated.sandbox.mockResolvedValue({ realHome: "/synthetic/no-account", runReads: [paths.project], agentHome: paths.agentHome, tmpRoot: paths.agentTmp, pnpmLocks: join(paths.dir, "locks"), toolchain: [process.execPath] });
  process.argv = [process.execPath, join(OBSERVER_CWD, "scripts/evals/turn.ts"), paths.dir, "sentinel prompt"];
  return paths;
}

/** Retained evidence and a frozen synthetic project; no session directories are read. */
async function scoredSubject(costUsd = 0) {
  const paths = await preparedSubject();
  const { readRunRecord, writeRunRecord } = await import("./run-dir.ts");
  const source = join(paths.project, "source.ts");
  const end = { ...await freezeSubject(paths, new Date().toISOString()), turnNumber: 1 };
  const retainedTurn: TurnRecord = { line: "earlier prompt", startedAt: end.at, durationMs: 0, costUsd, modelTurns: 1, isError: false };
  await writeRunRecord(paths, { ...await readRunRecord(paths), sessionId: "stand-in", turns: [retainedTurn], subjectEnd: end });
  await writeFile(paths.transcript, "retained transcript\n");
  const retained = [source, paths.record, paths.transcript, join(paths.dir, "subject-end.json")];
  for (const name of ["results.json", "mechanical-results.json", "window-claims.json"]) {
    const file = join(paths.dir, name);
    await writeFile(file, JSON.stringify({ retained: name }));
    retained.push(file);
  }
  const results = join(paths.dir, "results.json");
  await recordScored(paths, end, results);
  retained.push(join(paths.dir, "sealed-scored.json"));
  const bytes = () => Promise.all(retained.map((file) => readFile(file).catch(() => Buffer.from("MISSING RETAINED EVIDENCE"))));
  return { paths, end, results, bytes, retainedTurn };
}

beforeEach(() => {
  vi.resetModules();
  isolated.from = {};
  isolated.launch.mockReset();
  isolated.sandbox.mockReset();
  isolated.launch.mockRejectedValue(new Error("A test must never launch a real session."));
});

afterEach(async () => {
  process.argv = originalArgv;
  process.exitCode = originalExitCode;
  await Promise.all(temporary.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

it.each(["environment", "sandbox"])("preserves every retained byte when the %s prerequisite fails before a session starts", async (kind) => {
  const { paths, end, results, bytes } = await scoredSubject();
  const before = await bytes();
  if (kind === "sandbox") {
    isolated.from = { ANTHROPIC_API_KEY: "test-sentinel-never-used" };
    isolated.sandbox.mockRejectedValue(new Error("synthetic sandbox preparation failure"));
  }
  await expect(import("./turn.ts")).rejects.toThrow(kind === "environment" ? /Set CLAUDE_CODE_OAUTH_TOKEN or ANTHROPIC_API_KEY/ : /synthetic sandbox preparation failure/);
  expect(isolated.launch).not.toHaveBeenCalled();
  expect(await bytes()).toEqual(before);
  await expect(assertSubjectUnchanged(paths, end)).resolves.toBeUndefined();
  await expect(assertScored(paths, end, results)).resolves.toBeUndefined();
});

it("withholds prior scoring while preserving its bytes when a prepared turn reaches its launcher", async () => {
  const { paths, end, results, bytes } = await scoredSubject();
  const before = await bytes();
  isolated.from = { ANTHROPIC_API_KEY: "test-sentinel-never-used" };
  isolated.launch.mockImplementation(async (_args, options) => {
    options.onSpawn?.();
    await expect(assertScored(paths, end, results)).rejects.toThrow(/owns this run/);
    throw new Error("sentinel admitted launch boundary");
  });
  await expect(import("./turn.ts")).rejects.toThrow(/sentinel admitted launch boundary/);
  expect(isolated.launch).toHaveBeenCalledOnce();
  expect(await bytes()).toEqual(before);
  await expect(assertScored(paths, end, results)).rejects.toThrow(/owns this run/);
  await expect(assertSubjectUnchanged(paths, end)).resolves.toBeUndefined();
});

it("records only the closed turn's final cumulative result, freezes finished background output, and resumes the same session for sentence two", async () => {
  const paths = await preparedSubject();
  const { readRunRecord } = await import("./run-dir.ts");
  const { readAgentScenario } = await import("./scenario.ts");
  const scenario = await readAgentScenario(join(OBSERVER_CWD, "scenarios", "omnifocus-counts"));
  isolated.from = { ANTHROPIC_API_KEY: "test-sentinel-never-used", CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: "1" };
  const artifact = join(paths.project, "finished.txt");
  isolated.launch.mockImplementation(async (_args, options) => {
    options.onSpawn?.();
    expect(options.env["CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS"]).toBe("0");
    const index = isolated.launch.mock.calls.length;
    const messages = [
      { type: "system", subtype: "init", session_id: "same-sentinel-session", claude_code_version: "fake-only", model: scenario.model, plugins: [], mcp_servers: [] },
      { type: "result", subtype: "success", session_id: "same-sentinel-session", result: "still building", total_cost_usd: index === 1 ? 1 : 3, num_turns: 1, is_error: false },
    ];
    for (const message of messages) { expect(options.onLine?.(JSON.stringify(message))).toBe(true); }
    // A result event is not process close: the source boundary must still describe the earlier project.
    if (index === 1) {
      await expect(readFile(artifact)).rejects.toThrow(/ENOENT/);
    } else {
      expect(await readFile(artifact, "utf8")).toBe("background finished turn 1\n");
    }
    await writeFile(artifact, `background finished turn ${String(index)}\n`);
    const followUp = { type: "assistant", message: { usage: { input_tokens: 5, output_tokens: 8 } } };
    const final = { type: "result", subtype: "success", session_id: "same-sentinel-session", result: "finished", total_cost_usd: index * 2.5, num_turns: index === 1 ? 3 : 2, is_error: false };
    const status = { type: "system", subtype: "status", status: null };
    const rateLimit = { type: "rate_limit_event", session_id: "same-sentinel-session" };
    for (const message of [followUp, final, status, rateLimit]) { expect(options.onLine?.(JSON.stringify(message))).toBe(true); }
    return { code: 0, stdout: [...messages, followUp, final, status, rateLimit].map((message) => JSON.stringify(message)).join("\n") + "\n", stderr: "" };
  });
  for (const sentence of [1, 2]) {
    process.argv = [process.execPath, join(OBSERVER_CWD, "scripts/evals/turn.ts"), paths.dir, "--sentence", String(sentence)];
    await import("./turn.ts");
    const recorded = await readRunRecord(paths);
    expect(recorded.turns).toHaveLength(sentence);
    expect(recorded.turns.at(-1)).toMatchObject({ line: scenario.sentences[sentence - 1], costUsd: sentence * 2.5, modelTurns: sentence === 1 ? 3 : 2, isError: false });
    expect(recorded.subjectEnd?.turnNumber).toBe(sentence);
    await expect(readFile(join(paths.dir, "subject-start.json"))).rejects.toThrow(/ENOENT/);
    if (recorded.subjectEnd !== undefined) { await expect(assertSubjectUnchanged(paths, recorded.subjectEnd)).resolves.toBeUndefined(); }
    expect(await readFile(artifact, "utf8")).toBe(`background finished turn ${String(sentence)}\n`);
    vi.resetModules();
  }
  const [first, second] = isolated.launch.mock.calls;
  expect(first?.[1].input).toBe(scenario.sentences[0]);
  expect(second?.[1].input).toBe(scenario.sentences[1]);
  expect(first?.[0]).not.toContain("--resume");
  expect(second?.[0]).toEqual([...(first?.[0] ?? []), "--resume", "same-sentinel-session"]);
  const transcript = await readFile(paths.transcript, "utf8");
  expect(transcript).toContain('"total_cost_usd":2.5');
  expect(transcript).toContain('"total_cost_usd":5');
});

/** Process behavior used to reproduce failure boundaries with a synthetic child. */
interface StandInOutput {
  readonly exitCode?: number;
  readonly stayOpen?: boolean;
  readonly afterRefusal?: string;
  /** An otherwise successful retry can leave the project's files alone. */
  readonly noProjectWrites?: boolean;
  /** The child fails at startup before it can consume the prompt. */
  readonly closeInput?: boolean;
}

/** Runs the real stream reader behind the turn entry point, pinned to Node running a local fixture. */
async function standInTurn(paths: RunPaths, stdout: string, output: StandInOutput = {}): Promise<string[]> {
  const child = join(paths.dir, "turn-child.mjs");
  await writeFile(child, `
import { closeSync, writeFileSync } from "node:fs";
const afterRefusal = ${JSON.stringify(output.afterRefusal ?? null)};
process.exitCode = ${String(output.exitCode ?? 0)};
const emit = () => {
  if (!${String(output.noProjectWrites === true)}) {
    writeFileSync("child-ran.txt", "stand-in artifact");
  }
  process.stderr.write("stand-in stderr\\n", () => process.stdout.write(${JSON.stringify(stdout)}));
};
if (afterRefusal !== null) {
  // Wait for the actual stop request before writing the suffix that cannot undo it.
  const fallback = setTimeout(() => { process.exitCode = 17; }, 3000);
  process.once("SIGTERM", () => {
    clearTimeout(fallback);
    process.stdout.write(afterRefusal);
  });
} else if (${String(output.stayOpen === true)}) {
  // Leave stdin unread and outlive a graceful stop. The fallback bounds test failure.
  process.on("SIGTERM", () => {});
  setTimeout(() => { process.exitCode = 17; }, 3000);
  emit();
}
if (${String(output.closeInput === true)}) {
  // Close the pipe before publishing the startup failure so the large prompt cannot finish writing.
  closeSync(0);
  emit();
} else if (!${String(output.stayOpen === true)}) {
  process.stdin.resume();
  process.stdin.on("end", emit);
}
`);
  const launcher = await vi.importActual<typeof import("./claude.ts")>("./claude.ts");
  const executable = { path: process.execPath, sha256: createHash("sha256").update(await readFile(process.execPath)).digest("hex") };
  const delivered: string[] = [];
  isolated.from = { ANTHROPIC_API_KEY: "test-sentinel-never-used" };
  isolated.launch.mockImplementation(async (_args, options) => {
    const captured = await launcher.runClaude([child], {
      ...options,
      env: { HOME: paths.dir },
      executable,
      onLine: (line) => {
        delivered.push(line);
        return options.onLine?.(line) ?? true;
      },
    });
    if (output.stayOpen === true) {
      expect(captured.code, "the runner must await a signal-terminated child").toBeNull();
    }
    return captured;
  });
  return delivered;
}

/** Wire evidence for the ordinary stand-in session, with explicit overrides for contradictions. */
async function standInInit(overrides: Readonly<Record<string, unknown>> = {}): Promise<string> {
  const { readAgentScenario } = await import("./scenario.ts");
  const { model } = await readAgentScenario(join(OBSERVER_CWD, "scenarios", "omnifocus-counts"));
  return JSON.stringify({ type: "system", subtype: "init", session_id: "stand-in", claude_code_version: "stand-in", model, ...overrides });
}

/** A complete successful result unless a test supplies specific contradictory evidence. */
function standInResult(overrides: Readonly<Record<string, unknown>> = {}): string {
  return JSON.stringify({ type: "result", subtype: "success", session_id: "stand-in", result: "stand-in reply", is_error: false, total_cost_usd: 2.5, num_turns: 3, ...overrides });
}

it.each([
  ["cost USD", { total_cost_usd: 0.5 }],
  ["model turns", { num_turns: 1 }],
])("withholds grading when %s decreases within an invocation", async (_counter, decrease) => {
  const paths = await preparedSubject();
  const { readRunRecord } = await import("./run-dir.ts");
  const stdout = [await standInInit(), standInResult(), '{"type":"assistant","message":{"usage":{"input_tokens":5,"output_tokens":8}}}', standInResult(decrease)].join("\n");
  await standInTurn(paths, stdout);

  await import("./turn.ts");

  const recorded = await readRunRecord(paths);
  await expect(assertCompletedSubject(paths, recorded)).rejects.toThrow(/owns this run/);
  expect(recorded.turns).toEqual([]);
  expect(await readFile(paths.transcript, "utf8")).toBe(`${stdout}\n`);
  expect(process.exitCode).toBe(1);
});

it("spends the run when an error subtype contradicts a false error flag and a later result succeeds", async () => {
  const paths = await preparedSubject();
  const { readRunRecord } = await import("./run-dir.ts");
  const failed = standInResult({ subtype: "error_during_execution", result: undefined, errors: ["stand-in execution diagnostic"] });
  const stdout = [await standInInit(), failed, standInResult({ total_cost_usd: 5 })].join("\n");
  await standInTurn(paths, stdout);
  const report = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const reply = vi.spyOn(console, "log").mockImplementation(() => undefined);
  try {
    await import("./turn.ts");

    const recorded = await readRunRecord(paths);
    await expect(assertCompletedSubject(paths, recorded)).rejects.toThrow(/owns this run/);
    expect(recorded.turns).toEqual([expect.objectContaining({ costUsd: 5, modelTurns: 3, isError: true })]);
    expect(recorded.subjectEnd).toBeUndefined();
    expect(await readFile(paths.transcript, "utf8")).toBe(`${stdout}\n`);
    expect(report).toHaveBeenCalledWith(expect.stringContaining("stand-in execution diagnostic"));
    expect(reply).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  } finally {
    report.mockRestore();
    reply.mockRestore();
  }
});

it.each([
  ["no startup init", ["result"]],
  ["a result before init", ["result", "init", "result"]],
  ["an unnamed init", ["unnamed init", "result"]],
  ["a foreign result", ["init", "foreign result", "result"]],
  ["an unnamed result", ["init", "unnamed result", "result"]],
  ["a foreign init after a result", ["init", "result", "foreign init"]],
  ["a foreign init before the terminal result", ["init", "foreign init", "result"]],
  ["an unaccounted same-session init after a result", ["init", "result", "init"]],
] as const)("withholds grading for %s", async (_reason, sequence) => {
  const paths = await preparedSubject();
  const { readRunRecord } = await import("./run-dir.ts");
  const frames = {
    init: await standInInit(),
    "unnamed init": await standInInit({ session_id: undefined }),
    "foreign init": await standInInit({ session_id: "foreign" }),
    result: standInResult(),
    "foreign result": standInResult({ session_id: "foreign" }),
    "unnamed result": standInResult({ session_id: undefined }),
  };
  const stdout = sequence.map((name) => frames[name]).join("\n");
  await standInTurn(paths, stdout);

  await import("./turn.ts");

  const recorded = await readRunRecord(paths);
  await expect(assertCompletedSubject(paths, recorded)).rejects.toThrow(/owns this run/);
  expect(recorded.turns).toEqual([]);
  expect(recorded.sessionId).toBeUndefined();
  expect(await readFile(paths.transcript, "utf8")).toBe(`${stdout}\n`);
  expect(process.exitCode).toBe(1);
});

it("withholds grading when a requested resume produces another session's init and result", async () => {
  const { paths } = await scoredSubject();
  const { readRunRecord } = await import("./run-dir.ts");
  const recordBefore = await readFile(paths.record);
  const stdout = [await standInInit({ session_id: "foreign" }), standInResult({ session_id: "foreign" })].join("\n");
  await standInTurn(paths, stdout, { noProjectWrites: true });

  await import("./turn.ts");

  expect(isolated.launch.mock.calls[0]?.[0].slice(-2)).toEqual(["--resume", "stand-in"]);
  await expect(assertCompletedSubject(paths, await readRunRecord(paths))).rejects.toThrow(/owns this run/);
  expect(await readFile(paths.record)).toEqual(recordBefore);
  expect(await readFile(paths.transcript, "utf8")).toBe(`retained transcript\n${stdout}\n`);
  expect(process.exitCode).toBe(1);
});

it("refuses to resume recorded work without a session identity", async () => {
  const { paths } = await scoredSubject();
  const { readRunRecord, writeRunRecord } = await import("./run-dir.ts");
  const record = { ...await readRunRecord(paths) };
  delete record.sessionId;
  await writeRunRecord(paths, record);
  await standInTurn(paths, [await standInInit(), standInResult()].join("\n"), { noProjectWrites: true });

  await expect(import("./turn.ts")).rejects.toThrow(/session identity[\s\S]*replay/i);

  expect(isolated.launch).not.toHaveBeenCalled();
  expect(await readRunRecord(paths)).toEqual(record);
});

it("delivers each stdout line once and records a successful result without a final newline", async () => {
  const { paths, retainedTurn } = await scoredSubject();
  const { readRunRecord } = await import("./run-dir.ts");
  const init = await standInInit();
  const first = '{"type":"assistant"}';
  const result = standInResult({ total_cost_usd: 1.25, num_turns: 2 });
  const stdout = `${init}\n${first}\n${result}`;
  const delivered = await standInTurn(paths, stdout);

  await import("./turn.ts");

  expect(delivered).toEqual([init, first, result]);
  expect((await readRunRecord(paths)).turns).toEqual([
    retainedTurn,
    expect.objectContaining({ line: "sentinel prompt", costUsd: 1.25, modelTurns: 2, isError: false }),
  ]);
  expect(await readFile(paths.transcript, "utf8")).toBe(`retained transcript\n${stdout}\n`);
  expect(process.exitCode).toBe(originalExitCode);
});

it("withholds grading when assistant activity after the last result has no accounting", async () => {
  const paths = await preparedSubject();
  const { readRunRecord } = await import("./run-dir.ts");
  const result = standInResult({ result: "early reply" });
  const followUp = '{"type":"assistant","message":{"usage":{"input_tokens":5,"output_tokens":8}}}';
  const stdout = `${await standInInit()}\n${result}\n${followUp}`;
  await standInTurn(paths, stdout);
  const reply = vi.spyOn(console, "log").mockImplementation(() => undefined);
  try {
    await import("./turn.ts");

    const recorded = await readRunRecord(paths);
    expect(await readFile(join(paths.project, "child-ran.txt"), "utf8")).toBe("stand-in artifact");
    expect(await readFile(paths.transcript, "utf8")).toBe(`${stdout}\n`);
    await expect(assertCompletedSubject(paths, recorded)).rejects.toThrow(/owns this run/);
    expect(recorded.turns).toEqual([]);
    expect(process.exitCode).toBe(1);
    expect(reply).not.toHaveBeenCalled();
  } finally {
    reply.mockRestore();
  }
});

it.each([false, true])("withholds grading when a resumed session reports less than its recorded cumulative cost (older underreport: %s)", async (olderUnderreport) => {
  const { paths, end, retainedTurn } = await scoredSubject(2.5);
  const { readRunRecord, writeRunRecord } = await import("./run-dir.ts");
  const turns = olderUnderreport ? [retainedTurn, { ...retainedTurn, costUsd: 0.25 }] : [retainedTurn];
  const subjectEnd = { ...end, turnNumber: turns.length };
  await writeRunRecord(paths, { ...await readRunRecord(paths), sessionId: "prior-sentinel-session", turns, subjectEnd });
  const result = standInResult({ session_id: "prior-sentinel-session", result: "underreported reply", total_cost_usd: 0.5, num_turns: 1 });
  const stdout = `${await standInInit({ session_id: "prior-sentinel-session" })}\n${result}`;
  await standInTurn(paths, stdout, { noProjectWrites: true });
  const reply = vi.spyOn(console, "log").mockImplementation(() => undefined);
  try {
    await import("./turn.ts");

    expect(isolated.launch.mock.calls[0]?.[0].slice(-2)).toEqual(["--resume", "prior-sentinel-session"]);
    expect(await readFile(paths.transcript, "utf8")).toBe(`retained transcript\n${stdout}\n`);
    const recorded = await readRunRecord(paths);
    await expect(assertCompletedSubject(paths, recorded)).rejects.toThrow(/owns this run/);
    expect(recorded.turns).toEqual(turns);
    expect(recorded.subjectEnd).toEqual(subjectEnd);
    expect(process.exitCode).toBe(1);
    expect(reply).not.toHaveBeenCalled();
  } finally {
    reply.mockRestore();
  }
});

it.each([false, true])("rejects a provisional success and refuses grading its unrecorded project changes (final newline: %s)", async (newline) => {
  const { paths, retainedTurn } = await scoredSubject();
  const { readRunRecord } = await import("./run-dir.ts");
  const recordBefore = await readFile(paths.record);
  const manifest = join(paths.dir, "subject-end.json");
  const manifestBefore = await readFile(manifest);
  const result = standInResult({ result: "stand-in must not succeed" });
  const stdout = `${await standInInit()}\n${result}`;
  await standInTurn(paths, newline ? `${stdout}\n` : stdout, { exitCode: 17 });
  const report = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const reply = vi.spyOn(console, "log").mockImplementation(() => undefined);
  try {
    await import("./turn.ts");

    expect(process.exitCode).toBe(1);
    expect(report).toHaveBeenCalledWith(expect.stringContaining("the turn ended without a successful result (exit 17)"));
    expect(reply).not.toHaveBeenCalled();
    const recorded = await readRunRecord(paths);
    expect(recorded.turns).toEqual([retainedTurn]);
    expect(await readFile(paths.transcript, "utf8")).toBe(`retained transcript\n${stdout}\n`);
    expect(await readFile(join(paths.project, "child-ran.txt"), "utf8")).toBe("stand-in artifact");
    // Exercise the scorer's own admission check against the evidence the CLI left behind.
    await expect(assertSubjectUnchanged(paths, recorded.subjectEnd)).rejects.toThrow(/after the subject ended/);
    expect(await readFile(paths.record)).toEqual(recordBefore);
    expect(await readFile(manifest)).toEqual(manifestBefore);
  } finally {
    report.mockRestore();
    reply.mockRestore();
  }
});

it.each([false, true])("refuses a retry over unrecorded project changes (earlier recorded turn: %s)", async (earlierTurn) => {
  const paths = await preparedSubject();
  const { readRunRecord } = await import("./run-dir.ts");
  const stdout = `${await standInInit()}\n${standInResult()}`;
  if (earlierTurn) {
    await standInTurn(paths, stdout, { noProjectWrites: true });
    await import("./turn.ts");
    vi.resetModules();
  }
  const before = await readRunRecord(paths);
  expect(before.turns).toHaveLength(earlierTurn ? 1 : 0);
  const gradingRefusal = earlierTurn ? /after the subject ended/ : /no subject-end snapshot/;
  const recordBefore = await readFile(paths.record);
  const manifest = join(paths.dir, "subject-end.json");
  const manifestBefore = earlierTurn ? await readFile(manifest) : undefined;
  await standInTurn(paths, stdout, { exitCode: 17 });
  await import("./turn.ts");
  expect(process.exitCode).toBe(1);
  expect(await readFile(join(paths.project, "child-ran.txt"), "utf8")).toBe("stand-in artifact");
  const failedTranscript = await readFile(paths.transcript, "utf8");
  expect(failedTranscript).toBe(`${stdout}\n`.repeat(earlierTurn ? 2 : 1));
  await expect(assertSubjectUnchanged(paths, (await readRunRecord(paths)).subjectEnd)).rejects.toThrow(gradingRefusal);

  // A zero-exit child that makes no project edits must not claim the failed child's file.
  vi.resetModules();
  isolated.launch.mockClear();
  await standInTurn(paths, stdout, { noProjectWrites: true });
  const refusal = await import("./turn.ts").then(() => undefined, (error: unknown) => error);

  await expect(assertSubjectUnchanged(paths, (await readRunRecord(paths)).subjectEnd)).rejects.toThrow(gradingRefusal);
  expect(refusal).toHaveProperty("message", expect.stringMatching(/prepare\.ts[\s\S]*replay/i));
  expect(isolated.launch).not.toHaveBeenCalled();
  expect(await readFile(paths.record)).toEqual(recordBefore);
  expect(await readFile(paths.transcript, "utf8")).toBe(failedTranscript);
  if (earlierTurn) {
    expect(await readFile(manifest)).toEqual(manifestBefore);
  } else {
    await expect(readFile(manifest)).rejects.toThrow(/ENOENT/);
  }
});

it("spends a run when a failed first attempt left the project unchanged", async () => {
  const paths = await preparedSubject();
  const { readRunRecord } = await import("./run-dir.ts");
  const stdout = `${await standInInit()}\n${standInResult()}`;
  await standInTurn(paths, stdout, { exitCode: 17, noProjectWrites: true });
  await import("./turn.ts");
  expect(process.exitCode).toBe(1);
  expect((await readRunRecord(paths)).turns).toEqual([]);

  vi.resetModules();
  process.exitCode = originalExitCode;
  await standInTurn(paths, stdout, { noProjectWrites: true });
  await expect(import("./turn.ts")).rejects.toThrow(/prepare\.ts[\s\S]*replay/i);

  expect(isolated.launch).toHaveBeenCalledOnce();
  expect((await readRunRecord(paths)).turns).toEqual([]);
  expect(await readFile(paths.transcript, "utf8")).toBe(`${stdout}\n`);
});

/** Only a complete terminal result can account for the work left by the child. */
it.each([
  {},
  { total_cost_usd: 2.5 },
  { num_turns: 3 },
  { total_cost_usd: -1, num_turns: 3 },
  { total_cost_usd: 2.5, num_turns: 0.5 },
  { total_cost_usd: 2.5, num_turns: -1 },
])("refuses terminal accounting %j even after a complete provisional result", async (usage) => {
  const paths = await preparedSubject();
  const { readRunRecord } = await import("./run-dir.ts");
  const early = standInResult({ result: "still building" });
  const final = standInResult({ result: "finished", total_cost_usd: undefined, num_turns: undefined, ...usage });
  const stdout = `${await standInInit()}\n${early}\n${final}`;
  await standInTurn(paths, stdout);

  await import("./turn.ts");

  expect((await readRunRecord(paths)).turns).toEqual([]);
  expect(process.exitCode).toBe(1);
  expect(await readFile(paths.transcript, "utf8")).toBe(`${stdout}\n`);
  await expect(readFile(join(paths.dir, "subject-end.json"))).rejects.toThrow(/ENOENT/);
  await expect(mkdir(join(paths.dir, "turn.lock"))).rejects.toThrow(/EEXIST/);
});

it("refuses a new turn before a writer left by a force-stopped session makes its deferred write", async () => {
  const paths = await preparedSubject();
  const { readRunRecord } = await import("./run-dir.ts");
  const allowWrite = Promise.withResolvers<undefined>();
  const lateFile = join(paths.project, "late-build.txt");
  // Model a build with independent streams. Process close says nothing about when it writes.
  const build = allowWrite.promise.then(() => writeFile(lateFile, "aborted session output"));
  try {
    await standInTurn(paths, "{bad}\n", { stayOpen: true, noProjectWrites: true });
    await import("./turn.ts");
    expect(process.exitCode).toBe(1);
    await expect(readFile(lateFile)).rejects.toThrow(/ENOENT/);

    vi.resetModules();
    const success = '{"type":"result","is_error":false,"result":"stand-in success","total_cost_usd":1,"num_turns":1}';
    isolated.launch.mockImplementation(async (_args, options) => {
      options.onSpawn?.();
      allowWrite.resolve(undefined);
      await build;
      options.onLine?.(success);
      return { code: 0, stdout: success, stderr: "" };
    });
    const refusal = await import("./turn.ts").then(() => undefined, (error: unknown) => error);

    expect((await readRunRecord(paths)).turns, "the late write must never acquire the retry's accounting").toEqual([]);
    expect(refusal).toHaveProperty("message", expect.stringMatching(/prepare\.ts[\s\S]*replay/i));
    expect(isolated.launch).toHaveBeenCalledOnce();
  } finally {
    allowWrite.resolve(undefined);
    await build;
  }
  expect(await readFile(paths.transcript, "utf8")).toBe("{bad}\n");
  expect(await readFile(lateFile, "utf8")).toBe("aborted session output");
});

it.each([0, 1])("refuses a snapshot from an older unrecorded attempt with %s earlier turns", async (earlierTurns) => {
  const paths = await preparedSubject();
  const { readRunRecord, writeRunRecord } = await import("./run-dir.ts");
  // The older runner froze the project before deciding whether it could account for the attempt.
  const previous = { line: "earlier prompt", startedAt: new Date().toISOString(), durationMs: 0, costUsd: 1, modelTurns: 1, isError: false };
  await writeFile(join(paths.project, "unaccounted.txt"), "written by the unrecorded attempt");
  const subjectEnd = await freezeSubject(paths, new Date().toISOString());
  await writeRunRecord(paths, { ...await readRunRecord(paths), turns: earlierTurns === 0 ? [] : [previous], subjectEnd });
  await writeFile(paths.transcript, '{"type":"assistant"}\n');
  const evidence = () => Promise.all([paths.record, paths.transcript, join(paths.dir, "subject-end.json")].map((file) => readFile(file)));
  const before = await evidence();
  const result = '{"type":"result","result":"stand-in success","total_cost_usd":2,"num_turns":1}';
  await standInTurn(paths, result, { noProjectWrites: true });

  await expect(import("./turn.ts")).rejects.toThrow(/prepare\.ts[\s\S]*replay/i);

  expect(isolated.launch).not.toHaveBeenCalled();
  expect(await evidence()).toEqual(before);
});

it("refuses overlap before launching or recording another invocation's project changes", async () => {
  const paths = await preparedSubject();
  const { readRunRecord } = await import("./run-dir.ts");
  const alias = join(paths.dir, "run-alias");
  await symlink(paths.dir, alias, "dir");
  const atLauncher = Promise.withResolvers<undefined>();
  const allowFailure = Promise.withResolvers<undefined>();
  const firstFrame = '{"type":"assistant"}\n';
  const secondFrame = '{"type":"result","result":"second invocation","total_cost_usd":1,"num_turns":1}';
  isolated.from = { ANTHROPIC_API_KEY: "test-sentinel-never-used" };
  isolated.launch.mockImplementationOnce(async (_args, options) => {
    options.onSpawn?.();
    atLauncher.resolve(undefined);
    await allowFailure.promise;
    await writeFile(join(paths.project, "unaccounted.txt"), "written by the first invocation");
    return { code: 17, stdout: firstFrame, stderr: "no result" };
  });
  const first = import("./turn.ts");
  isolated.launch.mockImplementationOnce(async (_args, options) => {
    options.onSpawn?.();
    allowFailure.resolve(undefined);
    await first;
    options.onLine?.(secondFrame);
    return { code: 0, stdout: secondFrame, stderr: "" };
  });

  try {
    await Promise.race([atLauncher.promise, first]);
    // Ownership belongs to the physical run even when the second caller enters through an alias.
    process.argv[2] = alias;
    vi.resetModules();
    const overlap = await import("./turn.ts").then(() => undefined, (error: unknown) => error);
    // If the second launcher was admitted, it waited for the first failure and then returned success without editing.
    const record = await readRunRecord(paths);
    expect(record.turns, "an unrecorded invocation's output must never acquire another turn's accounting").toEqual([]);
    expect(overlap).toHaveProperty("message", expect.stringMatching(/owns this run/i));
    expect(isolated.launch).toHaveBeenCalledOnce();
  } finally {
    allowFailure.resolve(undefined);
    await first;
  }

  expect(await readFile(paths.transcript, "utf8")).toBe(firstFrame);
  await expect(assertSubjectUnchanged(paths, (await readRunRecord(paths)).subjectEnd)).rejects.toThrow(/no subject-end snapshot/);
  vi.resetModules();
  await expect(import("./turn.ts")).rejects.toThrow(/owns this run[\s\S]*prepare\.ts[\s\S]*replay/i);
  expect(isolated.launch).toHaveBeenCalledOnce();
});

it("keeps the sole completed turn gradable when another invocation races its preflight", async () => {
  const paths = await preparedSubject();
  const { readRunRecord } = await import("./run-dir.ts");
  const places = await isolated.sandbox(paths);
  const reachedPreflight = Promise.withResolvers<undefined>();
  const finishPreflight = Promise.withResolvers<undefined>();
  isolated.sandbox.mockImplementationOnce(async () => {
    reachedPreflight.resolve(undefined);
    await finishPreflight.promise;
    return places;
  });
  const stdout = `${await standInInit()}\n${standInResult({ result: "only one turn ran" })}`;
  await standInTurn(paths, stdout, { noProjectWrites: true });
  const first = import("./turn.ts").then(() => undefined, (error: unknown) => error);
  let second: unknown;
  try {
    await Promise.race([reachedPreflight.promise, first]);
    vi.resetModules();
    second = await import("./turn.ts").then(() => undefined, (error: unknown) => error);
  } finally {
    finishPreflight.resolve(undefined);
    await first;
  }

  expect([await first, second].filter((outcome) => outcome === undefined)).toHaveLength(1);
  expect(isolated.launch).toHaveBeenCalledOnce();
  const recorded = await readRunRecord(paths);
  expect(recorded.turns).toHaveLength(1);
  await expect(assertCompletedSubject(paths, recorded)).resolves.toEqual(recorded.subjectEnd);
});

it("releases ownership when the launcher cannot spawn a child", async () => {
  const { paths, end, results, bytes } = await scoredSubject();
  const before = await bytes();
  const launcher = await vi.importActual<typeof import("./claude.ts")>("./claude.ts");
  const executable = { path: process.execPath, sha256: createHash("sha256").update(await readFile(process.execPath)).digest("hex") };
  isolated.from = { ANTHROPIC_API_KEY: "test-sentinel-never-used" };
  isolated.launch.mockImplementation((_args, options) => launcher.runClaude([], {
    ...options, cwd: join(paths.dir, "missing-cwd"), env: { HOME: paths.dir }, executable,
  }));

  await expect(import("./turn.ts")).rejects.toThrow(/ENOENT/);

  expect(await bytes()).toEqual(before);
  await expect(assertScored(paths, end, results)).resolves.toBeUndefined();
});

it("leaves an abandoned ownership claim in place and directs recovery to a fresh run", async () => {
  const paths = await preparedSubject();
  const lock = join(paths.dir, "turn.lock");
  await mkdir(lock);
  const recordBefore = await readFile(paths.record);
  isolated.from = { ANTHROPIC_API_KEY: "test-sentinel-never-used" };

  await expect(import("./turn.ts")).rejects.toThrow(/owns this run[\s\S]*prepare\.ts[\s\S]*replay/i);

  expect(isolated.launch).not.toHaveBeenCalled();
  expect(await readFile(paths.record)).toEqual(recordBefore);
  await expect(mkdir(lock)).rejects.toThrow(/EEXIST/);
});

it.each([false, true])("preserves an initial session refusal when a matching init follows (final newline: %s)", async (newline) => {
  const { paths, retainedTurn } = await scoredSubject();
  const { readRunRecord } = await import("./run-dir.ts");
  const { readAgentScenario } = await import("./scenario.ts");
  const { model } = await readAgentScenario(join(OBSERVER_CWD, "scenarios", "omnifocus-counts"));
  const init = { type: "system", subtype: "init", session_id: "stand-in", claude_code_version: "stand-in", model };
  const refused = JSON.stringify({ ...init, model: "wrong-stand-in-model" });
  const result = '{"type":"result","result":"stand-in must not succeed"}';
  const suffix = newline ? `${JSON.stringify(init)}\n${result}\n` : `${result}\n${JSON.stringify(init)}`;
  const delivered = await standInTurn(paths, `${refused}\n`, { afterRefusal: suffix });
  const report = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const reply = vi.spyOn(console, "log").mockImplementation(() => undefined);
  try {
    await import("./turn.ts");

    expect(process.exitCode).toBe(1);
    expect(report).toHaveBeenCalledWith(expect.stringContaining('the session runs "wrong-stand-in-model"'));
    expect(reply).not.toHaveBeenCalled();
    expect((await readRunRecord(paths)).turns).toEqual([retainedTurn]);
    expect(await readFile(paths.transcript, "utf8")).toBe(`retained transcript\n${refused}\n${suffix}${newline ? "" : "\n"}`);
    expect(delivered).toEqual([refused]);
  } finally {
    report.mockRestore();
    reply.mockRestore();
  }
});

it("records the child's unterminated failure result after a provisional success", async () => {
  const { paths, retainedTurn } = await scoredSubject();
  const { readRunRecord } = await import("./run-dir.ts");
  const early = standInResult({ result: "early success", total_cost_usd: 1, num_turns: 1 });
  const failure = standInResult({ result: "terminal failure", total_cost_usd: 2, is_error: true });
  const stdout = `${await standInInit()}\n${early}\n${failure}`;
  await standInTurn(paths, stdout, { exitCode: 17 });
  const report = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const reply = vi.spyOn(console, "log").mockImplementation(() => undefined);
  try {
    await import("./turn.ts");

    expect((await readRunRecord(paths)).turns).toEqual([retainedTurn, expect.objectContaining({ costUsd: 2, modelTurns: 3, isError: true })]);
    expect(process.exitCode).toBe(1);
    expect(report).toHaveBeenCalledWith(expect.stringMatching(/exit 17[\s\S]*terminal failure[\s\S]*stand-in stderr/));
    expect(reply).not.toHaveBeenCalled();
    expect(await readFile(paths.transcript, "utf8")).toBe(`retained transcript\n${stdout}\n`);
  } finally {
    report.mockRestore();
    reply.mockRestore();
  }
});

it("retains a startup failure and both child streams when writing the prompt breaks the pipe", async () => {
  const { paths } = await scoredSubject();
  const recordBefore = await readFile(paths.record);
  const result = '{"type":"result","result":"stand-in startup failure","is_error":true}';
  await standInTurn(paths, result, { exitCode: 17, closeInput: true });
  process.argv[3] = "x".repeat(1024 * 1024);
  const report = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const reply = vi.spyOn(console, "log").mockImplementation(() => undefined);
  try {
    await import("./turn.ts");

    expect(process.exitCode).toBe(1);
    expect(report).toHaveBeenCalledWith(expect.stringMatching(/exit 17[\s\S]*EPIPE[\s\S]*stand-in startup failure[\s\S]*stand-in stderr/));
    expect(reply).not.toHaveBeenCalled();
    expect(await readFile(paths.transcript, "utf8")).toBe(`retained transcript\n${result}\n`);
    expect(await readFile(paths.record)).toEqual(recordBefore);
  } finally {
    report.mockRestore();
    reply.mockRestore();
  }
});

it("preserves a reported failure and its final accounting while withholding a new snapshot", async () => {
  const { paths, end, retainedTurn } = await scoredSubject();
  const { readRunRecord } = await import("./run-dir.ts");
  const reportedError = standInResult({ result: "stand-in error", total_cost_usd: 1, num_turns: 1, is_error: true });
  const result = standInResult({ result: "stand-in must not succeed", total_cost_usd: 5 });
  const stdout = `${await standInInit()}\n${reportedError}\n${result}`;
  await standInTurn(paths, stdout);
  const report = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const reply = vi.spyOn(console, "log").mockImplementation(() => undefined);
  try {
    await import("./turn.ts");

    const recorded = await readRunRecord(paths);
    expect(recorded.turns).toEqual([retainedTurn, expect.objectContaining({ costUsd: 5, modelTurns: 3, isError: true })]);
    expect(process.exitCode).toBe(1);
    expect(report).toHaveBeenCalledWith(expect.stringMatching(/exit 0[\s\S]*stand-in error[\s\S]*stand-in stderr/));
    expect(reply).not.toHaveBeenCalled();
    expect(await readFile(paths.transcript, "utf8")).toBe(`retained transcript\n${stdout}\n`);
    expect(await readFile(join(paths.project, "child-ran.txt"), "utf8")).toBe("stand-in artifact");
    expect(recorded.subjectEnd).toEqual(end);
    await expect(assertScored(paths, end)).rejects.toThrow(/owns this run/);
  } finally {
    report.mockRestore();
    reply.mockRestore();
  }
});

it.each([true, false])("reports malformed stdout without publishing new turn evidence (child still running: %s)", async (stayOpen) => {
  const { paths, end } = await scoredSubject();
  const recordBefore = await readFile(paths.record);
  const manifest = join(paths.dir, "subject-end.json");
  const manifestBefore = await readFile(manifest);
  const earlyResult = '{"type":"result","result":"provisional success"}';
  const malformed = "{bad}";
  const throughFailure = `${earlyResult}\n${malformed}`;
  const lateResult = '{"type":"result","result":"must not be delivered after failure"}';
  const stdout = stayOpen ? `${throughFailure}\n${lateResult}\n` : throughFailure;
  const delivered = await standInTurn(paths, stdout, { stayOpen });
  if (stayOpen) {
    process.argv[3] = "x".repeat(1024 * 1024);
  }
  const report = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const reply = vi.spyOn(console, "log").mockImplementation(() => undefined);
  try {
    await import("./turn.ts");

    expect(report).toHaveBeenCalledWith(expect.stringMatching(/stdout line 2[\s\S]*SyntaxError[\s\S]*stand-in stderr/));
    expect(reply).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
    expect(delivered).toEqual([earlyResult, malformed]);
    expect(await readFile(paths.transcript, "utf8")).toBe(`retained transcript\n${stdout}${stayOpen ? "" : "\n"}`);
    expect(await readFile(paths.record), "run.json must stay at the previous turn").toEqual(recordBefore);
    expect(await readFile(manifest), "subject-end.json must stay at the previous turn").toEqual(manifestBefore);
    await expect(assertSubjectUnchanged(paths, end)).rejects.toThrow(/after the subject ended/);
  } finally {
    report.mockRestore();
    reply.mockRestore();
  }
});
