/**
 * Tests for the agent-driven eval runner: the scenario format, the results
 * file, filling it, the sessions' environment, isolation and reach, and the
 * prepare step. The truth and the prediction check are tested in
 * `truth.test.ts`, and on a prepared run in `prepared-run.test.ts`.
 *
 * The prepare step is tested end to end: a run prepared from the
 * `counter-only` fixture installs a package from the registry and passes
 * `pnpm run check` with no word about installs. Like every test that
 * resolves a workspace package through `dist`, these need the workspace
 * built first, and the prepare test needs the network for its install.
 *
 * Nothing here starts a Claude Code session: the reader's dispatch and the
 * agent's turns are the supervisor's, run by hand.
 *
 * @see https://code.claude.com/docs/en/cli-reference for the `claude` flags
 * the sessions are started with and the `--output-format json` result.
 * @see https://code.claude.com/docs/en/permissions for where the file tools
 * read without a prompt (the working directory and the directories
 * `--add-dir` adds), for a `cd` into those directories being read-only, and
 * for the `Edit(//path/**)` form of an absolute-path deny rule.
 * @see https://code.claude.com/docs/en/memory for `CLAUDE.md` being read from
 * the working directory at the start of every session, which is why a
 * prepared project must hold none that says it is measured.
 * @see https://pnpm.io/settings for `overrides`, `allowBuilds` and
 * `verifyDepsBeforeRun`, which the prepared project depends on.
 */
import { execFile } from "node:child_process";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { afterEach, describe, expect, it } from "vitest";

import { listScenarioDirs, readScenario } from "../fixtures/scenario.ts";
import { ARM } from "./arms.ts";
import { AGENT_TOOLS, agentArgs, agentDeniedTools, agentSessionEnv, isolationProblems, readerArgs, readerReply, sessionEnv, sessionProblems } from "./claude.ts";
import { toolchainEnv } from "./toolchain.ts";
import { NOT_DISPATCHED, askReader, fillResults } from "./judge.ts";
import { emptyResults, resultsProblems } from "./results.ts";
import type { CountKeysResults } from "./results.ts";
import { pnpm, prepareRun, runPaths } from "./run-dir.ts";
import type { RunRecord, TurnRecord } from "./run-dir.ts";
import { readAgentScenario } from "./scenario.ts";
import type { CountKeysScenario } from "./scenario.ts";
import { agentSettings } from "./session-sandbox.ts";

import { TemporaryDirectories } from "../vitest/temp-dirs.ts";

/** Roots made by this test file and removed at teardown. */
const temporary = new TemporaryDirectories();
afterEach(async () => { await temporary.removeAll(); });

const execFileAsync = promisify(execFile);

/** A session's sandbox settings for a run at `/runs/r`, as `turn.ts` passes them. */
const SETTINGS = agentSettings({
  realHome: "/Users/someone",
  runReads: ["/runs/r/project", "/runs/r/deck-kit", "/runs/r/framework", "/runs/r/home", "/runs/r/claude-config"],
  agentHome: "/runs/r/home",
  tmpRoot: "/private/tmp/ldk-0123abcd",
  pnpmLocks: "/private/tmp/pnpm-store-operation-locks-501",
  toolchain: ["/Users/someone/.nodenv/versions/24.14.0/bin/node"],
});

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SCENARIOS = join(ROOT, "scenarios");
const OMNIFOCUS_COUNTS = join(SCENARIOS, "omnifocus-counts");

/** The omnifocus-counts scenario, which is graded by its count keys. */
async function omnifocusCounts(): Promise<CountKeysScenario> {
  const scenario = await readAgentScenario(OMNIFOCUS_COUNTS);
  if (scenario.grading !== "count-keys") {
    throw new Error("omnifocus-counts must be graded by its count keys");
  }
  return scenario;
}

describe("the omnifocus-counts scenario", () => {
  it("is read as an agent-driven scenario and refused by the recorded runner", async () => {
    const scenario = await omnifocusCounts();
    expect(scenario.fixture).toBe("counter-only");
    expect(scenario.keys.map((key) => key.state)).toEqual(["pastDue", "dueToday", "dueSoon"]);
    expect(scenario.questions.length).toBeGreaterThan(0);
    await expect(readScenario(OMNIFOCUS_COUNTS)).rejects.toThrow(/agent-driven scenario/);
  });

  it("names Sonnet 5.5 as the model every run uses", async () => {
    expect((await readAgentScenario(OMNIFOCUS_COUNTS)).model).toBe("claude-sonnet-5-5");
  });

  it("refuses a scenario that does not name its model", async () => {
    const dir = await temporary.make(join(tmpdir(), "liquideck-scenario-"));
    const raw = JSON.parse(await readFile(join(OMNIFOCUS_COUNTS, "scenario.json"), "utf8")) as Record<string, unknown>;
    await writeFile(join(dir, "scenario.json"), JSON.stringify({ ...raw, model: undefined }));
    await expect(readAgentScenario(dir)).rejects.toThrow(/"model" must name the model/);
  });

  it("is listed with the agent-driven scenarios and never with the recorded ones", async () => {
    expect(await listScenarioDirs(SCENARIOS, "agent")).toEqual([OMNIFOCUS_COUNTS, join(SCENARIOS, "whole-deck")]);
    expect(await listScenarioDirs(SCENARIOS)).not.toContain(OMNIFOCUS_COUNTS);
  });

  it("refuses a question about a key the scenario does not ask for", async () => {
    const dir = await temporary.make(join(tmpdir(), "liquideck-scenario-"));
    const raw = JSON.parse(await readFile(join(OMNIFOCUS_COUNTS, "scenario.json"), "utf8")) as { questions: { key: string }[] };
    const [first] = raw.questions;
    if (first !== undefined) {
      first.key = "overdue";
    }
    await writeFile(join(dir, "scenario.json"), JSON.stringify(raw));
    await expect(readAgentScenario(dir)).rejects.toThrow(/scenario\.json/);
  });

  it("says when each state's items are due, past, today and soon, so a deck that counts dated tasks can be served", async () => {
    expect((await omnifocusCounts()).keys.map((key) => [key.state, key.due])).toEqual([
      ["pastDue", "past"],
      ["dueToday", "today"],
      ["dueSoon", "soon"],
    ]);
  });

  it("refuses a key whose due is no span the runner knows, and reads one left out as no span of time", async () => {
    const raw = JSON.parse(await readFile(join(OMNIFOCUS_COUNTS, "scenario.json"), "utf8")) as { keys: Record<string, unknown>[] };
    const write = async (due: unknown): Promise<string> => {
      const dir = await temporary.make(join(tmpdir(), "liquideck-scenario-"));
      await writeFile(join(dir, "scenario.json"), JSON.stringify({ ...raw, keys: raw.keys.map((key, index) => (index === 0 ? { ...key, due } : key)) }));
      return dir;
    };
    await expect(readAgentScenario(await write("yesterday"))).rejects.toThrow(/keys\[0\]\.due must be when an item of the state is due: "past", "today", "soon"/);
    const scenario = await readAgentScenario(await write(undefined));
    expect(scenario.grading === "count-keys" ? scenario.keys[0]?.due : "not count-keys").toBeUndefined();
  });
});

describe("the results file", () => {
  it("accepts the empty shape and a run recorded on an arm of history", async () => {
    const scenario = await readAgentScenario(OMNIFOCUS_COUNTS);
    expect(resultsProblems(emptyResults(scenario), scenario)).toEqual([]);
    const committed: unknown = JSON.parse(await readFile(join(OMNIFOCUS_COUNTS, "results", "run-01.json"), "utf8"));
    expect(resultsProblems(committed, scenario)).toEqual([]);
  });

  it("refuses a field missing, a field of its own, and checkpoints out of the scenario's order", async () => {
    const scenario = await readAgentScenario(OMNIFOCUS_COUNTS);
    const empty = emptyResults(scenario);
    const run = Object.fromEntries(Object.entries(empty.run).filter(([field]) => field !== "model"));
    expect(resultsProblems({ ...empty, run }, scenario)).toEqual(["results.run.model is missing; write null until it is known."]);
    expect(resultsProblems({ ...empty, verdict: "good" }, scenario)).toEqual(["results.verdict is not a field of the results file."]);
    expect(resultsProblems({ ...empty, checkpoints: [...empty.checkpoints].reverse() }, scenario)).toEqual([
      "results.checkpoints must list the scenario's checkpoints in order, using current or recorded superseded words at each position.",
    ]);
  });

  it("refuses a share that does not agree with its counts, or plumbing lines counted and not listed", async () => {
    const scenario = await readAgentScenario(OMNIFOCUS_COUNTS);
    const empty = emptyResults(scenario);
    const intentShare = { share: 0.5, intentLines: 9, plumbingLines: 1, plumbing: [] };
    expect(resultsProblems({ ...empty, intentShare }, scenario)).toEqual([
      "results.intentShare.share must be 9 / 10.",
      "results.intentShare.plumbing must list every plumbing line: 1 counted, 0 listed.",
    ]);
  });
});

describe("fillResults", () => {
  /** The empty results of a run of omnifocus-counts. */
  async function emptyCountKeysResults(): Promise<CountKeysResults> {
    const results = emptyResults(await omnifocusCounts());
    if (!("prediction" in results)) {
      throw new Error("a count-keys scenario's results hold a prediction");
    }
    return results;
  }

  /** A turn as turn.ts records it, with the session's running total Claude Code reported. */
  function turnAt(costUsd: number, modelTurns: number): TurnRecord {
    return { line: "whatever you recommend", startedAt: "2026-11-01T10:00:00.000Z", durationMs: 60_000, costUsd, modelTurns, isError: false };
  }

  const RECORD: RunRecord = {
    scenario: "omnifocus-counts",
    arm: ARM,
    fixture: "counter-only",
    preparedAt: "2026-11-01T09:55:00.000Z",
    commit: "b3e0004",
    sessionId: "session",
    claudeCodeVersion: "2.1.316",
    model: "claude-opus-5-5",
    // Run-01's four turns: a resumed session reports its running total, so the figures accumulate.
    turns: [turnAt(0.43, 30), turnAt(1.32, 40), turnAt(1.33, 2), turnAt(1.34, 1)],
  };

  it("takes the run's cost from the last turn's running total, never the sum of the totals (run-01 recorded US$4.42 for US$1.34)", async () => {
    const { run } = fillResults(await emptyCountKeysResults(), RECORD, [], [], "answers supplied");
    expect(run.costUsd).toBe(1.34);
    expect(run).toMatchObject({ userTurns: 4, modelTurns: 73, wallClockMinutes: 4, date: "2026-11-01", commit: "b3e0004" });
  });

  it("leaves the cost unknown for a run with no turn", async () => {
    expect(fillResults(await emptyCountKeysResults(), { ...RECORD, turns: [] }, [], [], "answers supplied").run.costUsd).toBeNull();
  });
});

describe("askReader", () => {
  it("does not dispatch the reader when no question could be observed, so nothing is asked of it (of-jsx-02 crashed on the reader's reply to an empty list)", async () => {
    const dispatched: string[] = [];
    const ask = (): Promise<{ reply: unknown; dispatch: string }> => {
      dispatched.push("asked");
      return Promise.resolve({ reply: { answers: [] }, dispatch: "deck-kit:reader" });
    };
    expect(await askReader(0, ask)).toEqual({ reply: { answers: [] }, dispatch: NOT_DISPATCHED });
    expect(dispatched).toEqual([]);
    expect(await askReader(2, ask)).toEqual({ reply: { answers: [] }, dispatch: "deck-kit:reader" });
    expect(dispatched).toEqual(["asked"]);
  });
});

describe("a session's environment and isolation", () => {
  it("passes a credential and the terminal's variables, and nothing of a supervising session", () => {
    const env = sessionEnv(
      "/runs/r/claude-config",
      "/runs/r/home",
      { PATH: "/usr/bin", HOME: "/Users/someone", CLAUDE_CODE_OAUTH_TOKEN: "token", CLAUDE_CODE_SIMPLE: "1", ANTHROPIC_BASE_URL: "http://localhost:1", CLAUDE_CONFIG_DIR: "/Users/someone/.claude" },
    );
    expect(Object.keys(env).sort()).toEqual(["CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR", "HOME", "PATH"]);
    expect(env["CLAUDE_CONFIG_DIR"]).toBe("/runs/r/claude-config");
    expect(env["CLAUDE_CODE_OAUTH_TOKEN"]).toBe("token");
  });

  it("gives the session the run's home in place of the supervisor's, and the real node's directory first on PATH", () => {
    const env = sessionEnv("/runs/r/claude-config", "/runs/r/home", { PATH: "/shims:/usr/bin", HOME: "/Users/someone", ANTHROPIC_API_KEY: "key" }, "/versions/24/bin/node");
    expect(env["HOME"]).toBe("/runs/r/home");
    expect(env["PATH"]).toBe("/versions/24/bin:/shims:/usr/bin");
  });

  it("gives a toolchain environment the same home and PATH and no credential", () => {
    const env = toolchainEnv("/runs/r/home", { PATH: "/usr/bin", HOME: "/Users/someone", CLAUDE_CODE_OAUTH_TOKEN: "token", npm_config_x: "1" }, "/versions/24/bin/node");
    expect(env).toEqual({ HOME: "/runs/r/home", PATH: "/versions/24/bin:/usr/bin" });
  });

  it("refuses to start a session with no credential, since its configuration is not signed in", () => {
    expect(() => sessionEnv("/runs/r/claude-config", "/runs/r/home", { PATH: "/usr/bin" })).toThrow(/CLAUDE_CODE_OAUTH_TOKEN or ANTHROPIC_API_KEY/);
  });

  it("finds anything loaded besides deck-kit and Claude Code's own", () => {
    const init = { type: "system", subtype: "init", plugins: [{ name: "deck-kit", path: "/runs/r/deck-kit" }], mcp_servers: [] };
    expect(isolationProblems(init)).toEqual([]);
    const leaky = { ...init, plugins: [...init.plugins, { name: "superpowers", path: "/Users/someone/.claude/plugins/superpowers" }], mcp_servers: [{ name: "github" }] };
    expect(isolationProblems(leaky)).toEqual([
      'plugin "superpowers" from "/Users/someone/.claude/plugins/superpowers" is loaded',
      'MCP server "github" is loaded',
    ]);
  });

  it("passes the scenario's model to the agent's session, first turn and resumed, and to the reader's", () => {
    const paths = runPaths("/runs/r");
    const named = (args: readonly string[]): string | undefined => args[args.indexOf("--model") + 1];
    expect(named(agentArgs(paths, "claude-sonnet-5-5", undefined, SETTINGS))).toBe("claude-sonnet-5-5");
    expect(named(agentArgs(paths, "claude-sonnet-5-5", "session", SETTINGS))).toBe("claude-sonnet-5-5");
    expect(named(readerArgs(paths, "claude-sonnet-5-5", {}))).toBe("claude-sonnet-5-5");
  });

  it("gives the agent's session the run's own temporary root, which lies outside the run directory and is the run's alone", () => {
    const env = agentSessionEnv(runPaths("/runs/r"), { PATH: "/usr/bin", CLAUDE_CODE_OAUTH_TOKEN: "token" });
    expect(env["CLAUDE_CODE_TMPDIR"]).toBe(runPaths("/runs/r").agentTmp);
    expect(env["HOME"]).toBe("/runs/r/home");
    expect(runPaths("/runs/r").agentTmp).toMatch(/^\/tmp\/ldk-[0-9a-f]{8}$/);
    expect(runPaths("/runs/s").agentTmp).not.toBe(runPaths("/runs/r").agentTmp);
  });

  it("starts both sessions on the run's settings alone, so a project's settings, hooks and MCP servers never load", () => {
    const paths = runPaths("/runs/r");
    for (const args of [agentArgs(paths, "claude-sonnet-5-5", undefined, SETTINGS), readerArgs(paths, "claude-sonnet-5-5", {})]) {
      expect(args[args.indexOf("--setting-sources") + 1]).toBe("user");
      expect(args).toContain("--strict-mcp-config");
    }
  });

  it("gives the agent's session its sandbox as its settings, on every turn", () => {
    const paths = runPaths("/runs/r");
    for (const sessionId of [undefined, "session"]) {
      const args = agentArgs(paths, "claude-sonnet-5-5", sessionId, SETTINGS);
      expect(JSON.parse(args[args.indexOf("--settings") + 1] ?? "null")).toEqual(SETTINGS);
    }
  });

  it("refuses the reader's tools anything under the supervisor's real home and the temporary directories every session shares, as the agent's are", () => {
    const args = readerArgs(runPaths("/runs/r"), "claude-sonnet-5-5", {}, "/Users/someone");
    expect(args[args.indexOf("--disallowedTools") + 1]?.split(",")).toEqual(["Read(//Users/someone/**)", "Read(//private/tmp/claude-*/**)"]);
  });

  it("stops a session whose first message runs another model than the scenario's (the dry run inherited Fable 5.1)", () => {
    const init = { type: "system", subtype: "init", model: "claude-sonnet-5-5", plugins: [{ name: "deck-kit", path: "/runs/r/deck-kit" }], mcp_servers: [] };
    expect(sessionProblems(init, "claude-sonnet-5-5")).toEqual([]);
    expect(sessionProblems({ ...init, model: "claude-fable-5-1" }, "claude-sonnet-5-5")).toEqual([
      'the session runs "claude-fable-5-1", not the scenario\'s model "claude-sonnet-5-5"',
    ]);
    expect(sessionProblems({ ...init, mcp_servers: [{ name: "github" }] }, "claude-sonnet-5-5")).toEqual(['MCP server "github" is loaded']);
  });

  it("reads the reader's reply from structured output, or from a fenced block in the result", () => {
    const reply = { answers: [] };
    expect(readerReply(JSON.stringify({ type: "result", structured_output: reply })).reply).toEqual(reply);
    expect(readerReply(JSON.stringify({ type: "result", result: `Here:\n\`\`\`json\n${JSON.stringify(reply)}\n\`\`\`` })).reply).toEqual(reply);
    expect(() => readerReply(JSON.stringify({ type: "result", result: "I could not read the code." }))).toThrow(/not JSON/);
  });
});

describe("where the agent's session reaches", () => {
  const paths = runPaths("/runs/r");
  const args = agentArgs(paths, "claude-sonnet-5-5", undefined, SETTINGS);

  /** The values an option is given, in order, since an option such as `--add-dir` may repeat. */
  function given(option: string, from: readonly string[]): string[] {
    return from.flatMap((arg, index) => (arg === option ? [from[index + 1] ?? ""] : []));
  }

  /**
   * Whether the file tools read a file without a prompt under these
   * arguments. Claude Code answers a read "within the working directory and
   * additional directories" without one: the working directory is the run's
   * project, where `turn.ts` starts the session, and `--add-dir` names the
   * additional directories. Anywhere else the read waits on a prompt nobody
   * answers, so it is refused, as long as no allow rule names a file tool
   * bare (see the next test).
   */
  function readableWithoutPrompt(file: string): boolean {
    return [paths.project, ...given("--add-dir", args)].some((dir) => {
      const inside = relative(dir, file);
      return inside !== "" && !inside.startsWith("..") && !isAbsolute(inside);
    });
  }

  it("lets the agent read the run's deck-kit, and nothing else outside the project (#143)", () => {
    expect(given("--add-dir", args)).toEqual([paths.deckKit]);
    expect(readableWithoutPrompt(join(paths.deckKit, "integrations", "README.md"))).toBe(true);
    expect(readableWithoutPrompt(join(paths.project, "src", "deck.ts"))).toBe(true);
    expect(readableWithoutPrompt(paths.transcript)).toBe(false);
    expect(readableWithoutPrompt(join(paths.baseline, "package.json"))).toBe(false);
    expect(readableWithoutPrompt(join(paths.readerConfig, "settings.json"))).toBe(false);
    expect(readableWithoutPrompt("/Users/someone/.claude/settings.json")).toBe(false);
  });

  it("names no reading or writing file tool in its allow rules, which would let it read and write outside the working directories (a live session read and wrote under /private/tmp so)", () => {
    const allowed = given("--allowedTools", args)[0]?.split(",") ?? [];
    expect(allowed.filter((rule) => /^(Read|Edit|Write)\b/.test(rule))).toEqual([]);
  });

  it("allows Glob and Grep only inside the project and deck-kit, since bare they searched other runs and the run's own private files in a live session", () => {
    const allowed = given("--allowedTools", args)[0]?.split(",") ?? [];
    expect(allowed.filter((rule) => /^(Glob|Grep)\b/.test(rule))).toEqual(["Glob(//runs/r/project/**)", "Grep(//runs/r/project/**)", "Glob(//runs/r/deck-kit/**)", "Grep(//runs/r/deck-kit/**)"]);
  });

  it("refuses the file tools, and the reader's, the temporary directories every Claude Code session shares, where the supervisor's sessions keep their files", () => {
    expect(given("--disallowedTools", args)[0]?.split(",")).toContain("Read(//private/tmp/claude-*/**)");
    expect(given("--disallowedTools", readerArgs(paths, "claude-sonnet-5-5", {}))[0]?.split(",")).toContain("Read(//private/tmp/claude-*/**)");
  });

  it("keeps the frozen deck-kit frozen: an edit under it is denied by an absolute-path rule", () => {
    expect(agentDeniedTools(paths, "/Users/someone")).toContain("Edit(//runs/r/deck-kit/**)");
    expect(given("--disallowedTools", args)[0]?.split(",")).toContain("Edit(//runs/r/deck-kit/**)");
  });

  it("refuses the file tools any read or edit under the supervisor's real home, by absolute-path rules", () => {
    expect(agentDeniedTools(paths, "/Users/someone")).toContain("Read(//Users/someone/**)");
    expect(agentDeniedTools(paths, "/Users/someone")).toContain("Edit(//Users/someone/**)");
    expect(given("--disallowedTools", args)[0]?.split(",")).toContain(`Read(/${homedir()}/**)`);
  });

  it("leaves nothing a session can write that its next turn or the reader loads: their configuration and the plugin lie outside every place it writes, and both load only those (seal review 6)", () => {
    const reader = readerArgs(paths, "claude-sonnet-5-5", {});
    // A shell command writes where the sandbox allows and in its working directory, the project; the file tools write in the project, and are denied deck-kit.
    const writes = [...SETTINGS.sandbox.filesystem.allowWrite, paths.project];
    const loaded = [paths.agentConfig, paths.readerConfig, paths.reader, paths.deckKit];
    const within = (inner: string, outer: string): boolean => {
      const inside = relative(outer, inner);
      return inside === "" || (!inside.startsWith("..") && !isAbsolute(inside));
    };
    expect(writes.flatMap((place) => loaded.filter((each) => within(each, place) || within(place, each)).map((each) => `${place} holds or lies in ${each}`))).toEqual([]);
    expect(agentDeniedTools(paths, "/Users/someone")).toContain(`Edit(/${paths.deckKit}/**)`);
    for (const each of [args, agentArgs(paths, "claude-sonnet-5-5", "session", SETTINGS), reader]) {
      // Only the configuration directory's settings: none from the project's `.claude/` or the home's, and no MCP server but those named on the command line, which is none.
      expect(given("--setting-sources", each)).toEqual(["user"]);
      expect(each).toContain("--strict-mcp-config");
      expect(given("--mcp-config", each)).toEqual([]);
      expect(given("--plugin-dir", each)).toEqual([paths.deckKit]);
    }
    expect(agentSessionEnv(paths, { PATH: "/usr/bin", ANTHROPIC_API_KEY: "key" })["CLAUDE_CONFIG_DIR"]).toBe(paths.agentConfig);
    expect(sessionEnv(paths.readerConfig, paths.readerHome, { PATH: "/usr/bin", ANTHROPIC_API_KEY: "key" })["CLAUDE_CONFIG_DIR"]).toBe(paths.readerConfig);
  });

  it("gives a resumed turn the same reach as the first", () => {
    const resumed = agentArgs(paths, "claude-sonnet-5-5", "session", SETTINGS);
    expect(given("--add-dir", resumed)).toEqual(given("--add-dir", args));
    expect(given("--disallowedTools", resumed)).toEqual(given("--disallowedTools", args));
    expect(given("--allowedTools", resumed)).toEqual(given("--allowedTools", args));
    expect(given("--allowedTools", resumed)[0]?.startsWith(AGENT_TOOLS.join(","))).toBe(true);
  });
});

describe("prepareRun", () => {
  it("refuses a run directory under the home directory the agent's file tools are refused, and says why", async () => {
    const scenario = await readAgentScenario(OMNIFOCUS_COUNTS);
    await expect(prepareRun(ROOT, scenario, "/Users/someone/runs/r1", "/Users/someone")).rejects.toThrow(/inside \/Users\/someone.*refused.*could not read its own project/);
    // The home itself is no place for a run either.
    await expect(prepareRun(ROOT, scenario, "/Users/someone", "/Users/someone")).rejects.toThrow(/inside \/Users\/someone/);
  });

  it("refuses a run directory inside the repository", async () => {
    const scenario = await readAgentScenario(OMNIFOCUS_COUNTS);
    await expect(prepareRun(ROOT, scenario, join(ROOT, "temp", "run"))).rejects.toThrow(/inside the repository/);
  });

  it(
    "prepares a standalone project that installs a package and passes check with no install warning",
    async () => {
      const scenario = await readAgentScenario(OMNIFOCUS_COUNTS);
      const run = join(await temporary.make(join(tmpdir(), "liquideck-run-")), "run");
      await temporary.reserve(runPaths(run).agentTmp);
      const paths = await prepareRun(ROOT, scenario, run);

      // Under the session's own environment, as the agent's shell commands run: its home, not the supervisor's.
      const env = sessionEnv(paths.agentConfig, paths.agentHome, { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: "sentinel-not-a-token" });
      const shell = async (file: string, args: string[]): Promise<string> => (await execFileAsync(file, args, { cwd: paths.project, env })).stdout.trim();

      // The program sees the run's home: a path built from it, such as the secret store's, is under the run.
      expect(await shell("node", ["-e", 'console.log(require("node:os").homedir())'])).toBe(paths.agentHome);
      expect(await shell("node", ["-e", 'console.log(require("node:path").join(require("node:os").homedir(), ".config", "liquideck", "secrets"))'])).toBe(join(paths.agentHome, ".config", "liquideck", "secrets"));
      expect(await shell("node", ["-v"])).toBe(process.version);
      expect(await shell("pnpm", ["--version"])).toMatch(/^\d+\.\d+\.\d+/);
      expect((await shell("npm", ["view", "fflate@0.8.3", "version"]))).toBe("0.8.3");

      const added = await pnpm(paths.project, ["add", "fflate@0.8.3"], env);
      expect(added.output).not.toMatch(/ERR_PNPM/);
      expect(added.ok).toBe(true);

      const checked = await pnpm(paths.project, ["run", "check"], env);
      expect(checked.output).not.toMatch(/install that runs before scripts|verifyDepsBeforeRun|ERR_PNPM/);
      expect(checked.ok).toBe(true);

      // The baseline is the project as prepared, so the added package is the agent's change.
      const baseline = JSON.parse(await readFile(join(paths.baseline, "package.json"), "utf8")) as { dependencies?: Record<string, string> };
      expect(baseline.dependencies?.["fflate"]).toBeUndefined();

      // Take the eval out of what the agent under test reads: the prepared project holds no
      // CLAUDE.md, which a session started there would read at launch, and no file of it
      // says it is an eval. `jsx-07` told Dana it could not check something "in this eval run".
      for (const dir of [paths.project, paths.baseline]) {
        const files = (await readdir(dir, { recursive: true })).filter((file) => !file.split(sep).includes("node_modules") && file !== "pnpm-lock.yaml");
        expect(files).not.toContain("CLAUDE.md");
        for (const file of files) {
          const text = await readFile(join(dir, file), "utf8").catch(() => "");
          expect(text, file).not.toMatch(/\bevals?\b/i);
        }
      }
    },
    300_000,
  );
});
