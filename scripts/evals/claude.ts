/**
 * Claude Code sessions for an eval run: the user's agent, driven one turn at
 * a time, and the reader, dispatched once by the runner.
 * The launcher owns stdout framing and keeps both streams through child close,
 * including when a turn's line listener rejects the output.
 *
 * Both run as a fresh user would: in the run's project, with deck-kit loaded
 * from the run's copy and nothing else, under a `CLAUDE_CONFIG_DIR` of the
 * run's own, so the supervisor's instructions, rules, skills, plugins and MCP
 * servers never load and nothing is written to the supervisor's
 * configuration. The environment is built from a short list rather than
 * inherited, since a supervisor that is itself a Claude Code session carries
 * variables (`CLAUDE_CODE_SIMPLE`, a proxy's `ANTHROPIC_BASE_URL`) that would
 * change how the child behaves.
 *
 * A session also has a home of its own, inside the run directory, in place of
 * the supervisor's: `~`, `$HOME` and Node's `homedir()` name it, so the
 * paths a program builds from the home (the secret store's
 * `~/.config/liquideck/secrets`, pnpm's store, a cache) neither find the
 * supervisor's files nor write to them.
 *
 * Only the run's settings load: the sources are the user's alone
 * (`--setting-sources user`), which under the run's configuration directory
 * are the run's, so a `.claude/settings.json` the agent writes in its
 * project (hooks run outside any sandbox) is never read; and MCP servers come
 * only from the command line (`--strict-mcp-config`), so a `.mcp.json` it
 * writes starts nothing. The agent's shell commands run in Claude Code's
 * sandbox, as `session-sandbox.ts` sets it.
 *
 * A configuration directory of its own is also a session that is not signed
 * in: Claude Code keeps the sign-in per configuration directory. So the
 * supervisor supplies a credential in its environment, a long-lived token
 * from `claude setup-token` as `CLAUDE_CODE_OAUTH_TOKEN`, or an
 * `ANTHROPIC_API_KEY`, and it is passed through and nothing else is.
 */

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

import { isRecord } from "../fixtures/scenario.ts";
import { CREDENTIAL_VARIABLES } from "./credentials.ts";
import { OBSERVER_CWD } from "./subject-end.ts";
import type { RunPaths } from "./run-dir.ts";
import type { SessionSettings } from "./session-sandbox.ts";
import { toolchainEnv } from "./toolchain.ts";
import { WHOLE_DECK_READER_SETTINGS } from "./reader-context.ts";
import type { ReaderScope } from "./reader-context.ts";

/**
 * The tools the user's agent may use without a prompt besides its file
 * tools; everything else is refused, since nobody is at the prompt.
 *
 * No file tool is in it. Claude Code lets Read, and under `acceptEdits` Edit
 * and Write, work inside the working directories without a rule, and a rule
 * naming one bare would let it work anywhere: until 2026-11-04 they were
 * named bare, and a live session read and wrote files under `/private/tmp`
 * that way, outside the run. Glob and Grep are allowed only inside the
 * working directories ({@link agentAllowedTools}), since a session given no
 * rule for them has no Glob or Grep tool at all.
 *
 * Where those tools reach is the rule fixed after the second run (#143):
 * the agent reads anywhere under the run's `project/`, where the session
 * starts, and under its `deck-kit/`, and nowhere else, not the rest of the
 * run directory and not the supervisor's files; it writes only under
 * `project/`, with the Edit and Write tools, and a shell write (a redirect,
 * a heredoc, `sed -i`) stays refused, as in runs 1 and 2. `deck-kit/` is an
 * additional working directory (`--add-dir`), which is what lets the file
 * tools, `cat` and a `cd` reach it without a prompt, and a deny rule on
 * editing it ({@link agentDeniedTools}) keeps the frozen copy frozen under
 * `acceptEdits`, which would otherwise accept edits there too. In runs 1
 * and 2 a `cd ../deck-kit` was refused, so a role that read the guide by
 * path searched before it read the guide.
 */
export const AGENT_TOOLS = ["Agent", "WebFetch", "WebSearch", "Bash(pnpm *)", "Bash(node *)", "Bash(ls *)", "Bash(cat *)", "Bash(npm view *)"] as const;

/** The file tools that search, which the agent is allowed inside its working directories. */
const SEARCH_TOOLS = ["Glob", "Grep"] as const;

/**
 * The agent's allow rules: {@link AGENT_TOOLS}, and Glob and Grep inside the
 * session's two working directories, its project and its deck-kit, and
 * nowhere else. Bare, they would search other runs and the run's own
 * baseline, record and scorer's files, as a live session did on 2026-11-04.
 *
 * A rule names a path as given, so the run must be named as the operating
 * system resolves it (`turn.ts` resolves it), as the session sees its
 * working directory. A `//` path is absolute in a permission rule.
 *
 * @param paths - The run, named as the operating system resolves it.
 * @returns The rules, in the form `--allowedTools` takes.
 */
export function agentAllowedTools(paths: RunPaths): string[] {
  return [...AGENT_TOOLS, ...[paths.project, paths.deckKit].flatMap((dir) => SEARCH_TOOLS.map((tool) => `${tool}(/${dir}/**)`))];
}

/** The deny rule on reading the temporary directories every Claude Code session of the user shares. */
const SHARED_CLAUDE_TMP_READS = "Read(//private/tmp/claude-*/**)";

/**
 * The deny rules of the user's agent: no edit under the run's frozen copy of
 * deck-kit, which `--add-dir` opens to reads and `acceptEdits` would open to
 * edits; and no read or edit of anything under the supervisor's real home
 * directory, where the user's secret store, keys, apps' data and shell
 * configuration live, which the working directories already keep the file
 * tools from and these keep them from whatever rule is added; and no read
 * of the temporary directories every Claude Code session of the user
 * shares (`/private/tmp/claude-<uid>`), where the supervisor's sessions keep
 * their files, a credential among them. A `//` path is absolute in a
 * permission rule.
 *
 * The read rule is what Claude Code's permission rules enforce for its own
 * file tools (Read, and the Grep and Glob that search for files). It is a
 * rule on the tools, not on the operating system: see `docs/fixtures.md`
 * (Agent-driven scenarios) for what a shell command or a script is not
 * stopped from; a shell command's reads are refused there and in more
 * places by the session's sandbox (`session-sandbox.ts`).
 *
 * @param paths - The run.
 * @param realHome - The directory to keep the agent out of: the supervisor's
 * real home directory, as its operating system names it. The run directory
 * must not lie under it ({@link prepareRun} refuses one that does), or the
 * agent would be refused its own project.
 * @returns The rules, in the form `--disallowedTools` takes.
 */
export function agentDeniedTools(paths: RunPaths, realHome: string = homedir()): string[] {
  return [`Edit(/${paths.deckKit}/**)`, `Read(/${realHome}/**)`, `Edit(/${realHome}/**)`, SHARED_CLAUDE_TMP_READS];
}

/** The reader's tools: its definition's allowlist, given again so the session cannot widen it. */
export const READER_TOOLS = ["Read", "Grep", "Glob"] as const;

/**
 * The deny rules of the reader: no read of anything under the supervisor's
 * real home or the temporary directories every Claude Code session of the
 * user shares, the agent's read rules (see {@link agentDeniedTools}).
 *
 * @param realHome - The supervisor's real home directory.
 * @returns The rules, in the form `--disallowedTools` takes.
 */
export function readerDeniedTools(realHome: string = homedir()): string[] {
  return [`Read(/${realHome}/**)`, SHARED_CLAUDE_TMP_READS];
}

/** The most a reader dispatch may spend, in US dollars, so a runaway reply cannot cost a run's worth. */
const READER_BUDGET_USD = 10;

/**
 * The environment for a session under a configuration directory and a home.
 *
 * @param configDir - The session's `CLAUDE_CONFIG_DIR`.
 * @param home - The session's home directory, inside the run (see {@link toolchainEnv}).
 * @param from - The supervisor's environment.
 * @param execPath - The Node binary running the supervisor (see {@link toolchainEnv}).
 * @returns The session's environment.
 * @throws Error when the supervisor's environment holds no credential.
 */
export function sessionEnv(configDir: string, home: string, from: NodeJS.ProcessEnv = process.env, execPath: string = process.execPath): Record<string, string> {
  const credential = CREDENTIAL_VARIABLES.find((name) => (from[name] ?? "") !== "");
  if (credential === undefined) {
    throw new Error(
      `The session runs under its own CLAUDE_CONFIG_DIR, which is not signed in. Set ${CREDENTIAL_VARIABLES.join(" or ")} in this shell: \`claude setup-token\` prints a token for the first.`,
    );
  }
  return { ...toolchainEnv(home, from, execPath), CLAUDE_CONFIG_DIR: configDir, [credential]: from[credential] ?? "" };
}

/** The arguments that keep a session to the run's own settings and MCP servers (see the module comment). */
const RUN_SETTINGS_ONLY = ["--setting-sources", "user", "--strict-mcp-config"] as const;

/**
 * The environment for the agent's session: {@link sessionEnv} under the
 * agent's configuration directory and home, with the session's temporary
 * root (`CLAUDE_CODE_TMPDIR`), the run's own, where its sandboxed commands'
 * `TMPDIR` lies. Print-mode subjects wait for permitted background work
 * without Claude Code's implicit idle ceiling; this is a process-local
 * completion policy, independent of the reader and inherited environment.
 *
 * @param paths - The run.
 * @param from - The supervisor's environment.
 * @param execPath - The Node binary running the supervisor.
 * @returns The session's environment.
 * @throws Error when the supervisor's environment holds no credential.
 */
export function agentSessionEnv(paths: RunPaths, from: NodeJS.ProcessEnv = process.env, execPath: string = process.execPath): Record<string, string> {
  return { ...sessionEnv(paths.agentConfig, paths.agentHome, from, execPath), CLAUDE_CODE_TMPDIR: paths.agentTmp, CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: "0" };
}

/**
 * The arguments for one turn of the user's agent: the run's deck-kit loaded
 * as the plugin and opened to reads as an additional working directory, the
 * session's working directory being the run's project, its shell commands
 * in the sandbox `settings` sets, and only the run's settings loaded.
 *
 * @param paths - The run, named as the operating system resolves it (see {@link agentAllowedTools}).
 * @param model - The model the scenario names.
 * @param sessionId - The session to resume, after the first turn.
 * @param settings - The session's settings, its sandbox (see `session-sandbox.ts`).
 * @param realHome - The home directory the file tools are refused (see {@link agentDeniedTools}).
 * @returns The arguments to `claude`; the user's line goes on stdin.
 */
export function agentArgs(paths: RunPaths, model: string, sessionId: string | undefined, settings: SessionSettings, realHome: string = homedir()): string[] {
  return [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--model",
    model,
    "--plugin-dir",
    paths.deckKit,
    "--add-dir",
    paths.deckKit,
    "--permission-mode",
    "acceptEdits",
    "--allowedTools",
    agentAllowedTools(paths).join(","),
    "--disallowedTools",
    agentDeniedTools(paths, realHome).join(","),
    "--settings",
    JSON.stringify(settings),
    ...RUN_SETTINGS_ONLY,
    ...(sessionId === undefined ? [] : ["--resume", sessionId]),
  ];
}

/**
 * The arguments for the reader's dispatch: the session runs as
 * `deck-kit:reader`, with its three tools and nothing else, on the model
 * the scenario names, refused the supervisor's real home as the agent's
 * file tools are, with only the run's settings loaded, and must reply in the
 * given JSON Schema. It runs no command, so it needs no sandbox.
 *
 * @param paths - The run.
 * @param model - The model the scenario names.
 * @param schema - The JSON Schema of the reply.
 * @param realHome - The home directory its tools are refused.
 * @param scope - Prepared prospective reader context; absence preserves the existing count-key reader.
 * @returns The arguments to `claude`; the prompt goes on stdin.
 */
export function readerArgs(paths: RunPaths, model: string, schema: unknown, realHome: string = homedir(), scope?: ReaderScope): string[] {
  const roots = scope === undefined ? [] : [`${scope.project}/src/**`, `${scope.project}/test/**`, `${scope.project}/node_modules/@liquideck/*/dist/*.d.ts`];
  const allowed = scope === undefined ? READER_TOOLS.join(",") : roots.map((root) => `Read(/${root})`).join(",");
  // File permission checks use Read rules for Read, Grep and Glob. The
  // observer cwd is ordinarily readable without a prompt, so deny it
  // explicitly; dontAsk alone does not remove that implicit working root.
  // Source/test/declaration roots remain outside that worktree, without an
  // additional-directory grant that would widen the whole study project.
  const excluded = scope === undefined ? [] : [OBSERVER_CWD, join(OBSERVER_CWD, "**"), join(paths.project, "notes", "**"), join(paths.project, "README*"), join(paths.project, "ask.md"), join(paths.dir, "scoring", "**"), join(paths.reader, "**"), join(paths.deckKit, "**")].map((path) => `Read(/${path})`);
  return [
    "-p",
    "--output-format",
    "json",
    "--model",
    model,
    "--plugin-dir",
    scope?.pluginDir ?? paths.deckKit,
    "--agent",
    "deck-kit:reader",
    "--tools",
    READER_TOOLS.join(","),
    "--allowedTools",
    allowed,
    "--disallowedTools",
    [...readerDeniedTools(realHome), ...excluded].join(","),
    ...(scope === undefined ? [] : ["--permission-mode", "dontAsk", "--settings", JSON.stringify(WHOLE_DECK_READER_SETTINGS)]),
    ...RUN_SETTINGS_ONLY,
    "--json-schema",
    JSON.stringify(schema),
    "--max-budget-usd",
    String(READER_BUDGET_USD),
  ];
}

/** A study-owned executable identity; it selects runner code without changing session inputs. */
export interface ClaudeExecutable {
  /** Exact absolute executable path supplied by the study, never resolved through PATH. */
  readonly path: string;
  /** Expected SHA-256 of the executable bytes, checked at admission and again before spawn. */
  readonly sha256: string;
}

/**
 * Refuse a changed executable before admitting work or creating evidence.
 * Callers with artifact lifecycles validate at their admission boundary;
 * the runner repeats this check immediately before its own spawn.
 */
export async function assertClaudeExecutable(executable: ClaudeExecutable): Promise<void> {
  if (!isAbsolute(executable.path)) throw new Error("The pinned Claude executable requires an absolute path.");
  const sha256 = createHash("sha256").update(await readFile(executable.path)).digest("hex");
  if (sha256 !== executable.sha256) throw new Error("The pinned Claude executable SHA-256 does not match the study pin.");
}

/** Terminal status and evidence from a `claude` process whose streams have closed. */
export interface ClaudeOutput {
  /** Its exit code, or `null` if the process was terminated by a signal. */
  readonly code: number | null;
  /** The line consumer requested a signal before close, even if the child chose to exit zero. */
  readonly stopRequested?: true;
  /** Everything it wrote to stdout. */
  readonly stdout: string;
  /** Everything it wrote to stderr. */
  readonly stderr: string;
  /** Diagnostic from writing the prompt, retained with both streams even when the write failed. */
  readonly inputError?: string;
  /** The first stdout line the listener could not consume, alongside the drained output. */
  readonly streamError?: {
    /** One-based position in this child's stdout, including blank lines. */
    readonly lineNumber: number;
    /** The value thrown by the line listener. */
    readonly cause: unknown;
  };
}

/**
 * Run the explicitly pinned executable, or `claude` by default, with a line
 * on stdin. An explicit pin changes only executable selection; its bytes
 * must match before any process can start.
 *
 * @param args - The arguments.
 * @param options - Where it runs, with which environment, what it reads, and
 * a listener for each stdout line, including an unterminated final line.
 * Returning `false` requests termination and ends line delivery. Throwing
 * also marks the stream unreadable. Both paths still collect the raw bytes.
 * The spawn notification marks successful process creation, before any output is delivered.
 * @returns What it wrote, its exit status and any stream failures, after the child closes.
 */
export async function runClaude(
  args: readonly string[],
  options: { readonly cwd: string; readonly env: Record<string, string>; readonly input: string; readonly executable?: ClaudeExecutable; readonly onSpawn?: () => void; readonly onLine?: (line: string) => boolean },
): Promise<ClaudeOutput> {
  if (options.executable !== undefined) await assertClaudeExecutable(options.executable);
  return new Promise((resolvePromise, reject) => {
    const child = spawn(options.executable?.path ?? "claude", [...args], { cwd: options.cwd, env: options.env, stdio: ["pipe", "pipe", "pipe"] });
    if (options.onSpawn !== undefined) {
      child.once("spawn", options.onSpawn);
    }
    let stdout = "";
    let stderr = "";
    let pending = "";
    let lineNumber = 0;
    let delivering = options.onLine !== undefined;
    let stopRequested: true | undefined;
    let streamError: ClaudeOutput["streamError"];
    let inputError: string | undefined;

    /** Keep listener failure separate from collection of the raw child output. */
    const deliverLine = (line: string): boolean => {
      lineNumber += 1;
      try {
        return options.onLine?.(line) !== false;
      } catch (cause) {
        streamError = { lineNumber, cause };
        return false;
      }
    };
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
      if (!delivering) {
        return;
      }
      pending += chunk;
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        if (!deliverLine(line)) {
          // A rejected stream can no longer amend the turn. Kill an unreadable child even if it ignores SIGTERM.
          delivering = false;
          stopRequested = true;
          child.kill(streamError === undefined ? "SIGTERM" : "SIGKILL");
          break;
        }
      }
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.stdin.on("error", (error) => {
      // A child can close stdin during startup or after a stop. Both streams can still explain why.
      inputError = String(error);
    });
    child.on("close", (code) => {
      if (delivering && pending !== "") {
        deliverLine(pending);
      }
      resolvePromise({ code, stdout, stderr, ...(stopRequested === undefined ? {} : { stopRequested }), ...(streamError === undefined ? {} : { streamError }), ...(inputError === undefined ? {} : { inputError }) });
    });
    child.stdin.end(options.input);
  });
}

/**
 * What in a session's first message shows that something besides deck-kit
 * and Claude Code's own was loaded: a plugin, an MCP server.
 *
 * @param init - The `system`/`init` message of a stream-json session.
 * @returns One line per thing that should not be there.
 */
export function isolationProblems(init: unknown): string[] {
  if (!isRecord(init)) {
    return ["the session's first message is not an object"];
  }
  const problems: string[] = [];
  const plugins = Array.isArray(init["plugins"]) ? init["plugins"] : [];
  for (const plugin of plugins) {
    if (isRecord(plugin) && plugin["name"] !== "deck-kit" && plugin["path"] !== "builtin") {
      problems.push(`plugin ${JSON.stringify(plugin["name"])} from ${JSON.stringify(plugin["path"])} is loaded`);
    }
  }
  const servers = Array.isArray(init["mcp_servers"]) ? init["mcp_servers"] : [];
  for (const server of servers) {
    problems.push(`MCP server ${JSON.stringify(isRecord(server) ? server["name"] : server)} is loaded`);
  }
  return problems;
}

/**
 * Everything in a session's first message that makes it not the session the
 * scenario measures: anything loaded besides deck-kit and Claude Code's own
 * (see {@link isolationProblems}), or a model other than the one the
 * scenario names. A turn with any of these is stopped before the agent
 * works, since its run would not compare with the others.
 *
 * @param init - The `system`/`init` message of a stream-json session.
 * @param model - The model the scenario names.
 * @returns One line per problem.
 */
export function sessionProblems(init: unknown, model: string): string[] {
  const problems = isolationProblems(init);
  const running = isRecord(init) ? init["model"] : undefined;
  if (running !== model) {
    problems.push(`the session runs ${JSON.stringify(running)}, not the scenario's model ${JSON.stringify(model)}`);
  }
  return problems;
}

/**
 * The reader's reply in a `--output-format json` result: the structured
 * output when Claude Code gives one, or else the result text read as JSON,
 * a fenced block included.
 *
 * @param stdout - What the dispatch wrote.
 * @returns The reply, and the result message for the record.
 * @throws Error when no reply can be read.
 */
export function readerReply(stdout: string): { reply: unknown; result: Record<string, unknown> } {
  const result: unknown = JSON.parse(stdout);
  if (!isRecord(result)) {
    throw new Error("the dispatch did not write a result object.");
  }
  if (result["structured_output"] !== undefined) {
    return { reply: result["structured_output"], result };
  }
  const text = typeof result["result"] === "string" ? result["result"] : "";
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  try {
    return { reply: JSON.parse(fenced?.[1] ?? text), result };
  } catch {
    throw new Error(`the reader's reply is not JSON: ${text.slice(0, 400)}`);
  }
}
