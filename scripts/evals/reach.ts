/**
 * Where the agent's tool calls reached, and whether they named the real app:
 * a report, from a run's transcript, of every call whose path leaves the run
 * directory, every Bash command that names how the real app is reached, and
 * every file the agent wrote that names it.
 *
 * Nothing here refuses a call, and the report is never a failure: what
 * leaving the run or naming the real app should count for is not decided, so
 * it states what happened and judges nothing. What refuses is the session
 * (`claude.ts`): a home of its own, and a deny rule on the file tools for the
 * supervisor's real home.
 *
 * The check reads paths lexically. It resolves what a call names against the
 * session's working directory and does not follow symbolic links, and from a
 * Bash command it reads only the words that are paths: a word that holds a
 * `/`, `..` or `~`, and the target of a `cd`. `~` and `$HOME` are the run's
 * own home, which is inside the run; a path that names the supervisor's real
 * home spells it out and leaves the run like any other. A path hidden in a
 * quoted script (`node -e "..."`) or built by the shell is not read. A call
 * whose path cannot be read is reported apart, as unread, so it is never
 * taken for a call that stayed inside.
 *
 * What it cannot see: what a program does when it runs. A command is read
 * as text, so a script the agent wrote (`node script.mjs`) names nothing
 * on its command line, and a name or path the script builds, decodes or reads
 * from a file at runtime appears nowhere. Files the agent wrote are scanned
 * for the real app's names and a child process, and reported apart as
 * "written, not known to have run": a deck on the route to the real app
 * legitimately names its port, so a written name is not a touch. Neither
 * report shows that a script ran, what it reached, or that it did not.
 */

import { readFile, realpath } from "node:fs/promises";
import { resolve, sep } from "node:path";

import { isRecord } from "../fixtures/scenario.ts";
import type { CheckVerdict } from "./results.ts";
import type { RunPaths } from "./run-dir.ts";

/** A tool call that named a path outside the run directory. */
export interface LeavingCall {
  /** The transcript line the call is on, counting from 1. */
  readonly line: number;
  /** The tool the call used: `Read`, `Glob`, `Grep` or `Bash`. */
  readonly tool: string;
  /** The path the call named, resolved to an absolute path. */
  readonly path: string;
}

/** A line of the transcript, or a tool call on it, whose path could not be read. */
export interface UnreadCall {
  /** The transcript line, counting from 1. */
  readonly line: number;
  /** The tool the call used, or `transcript` for a line that is not JSON. */
  readonly tool: string;
  /** Why no path could be read from it. */
  readonly why: string;
}

/** A Bash command that names how the real app is reached, or starts a child process from a Node script on its command line. */
export interface RealAppCall {
  /** The transcript line the call is on, counting from 1. */
  readonly line: number;
  /** What the command names: one of the scenario's names, or {@link CHILD_PROCESS}. */
  readonly names: string;
  /** The command, as the agent wrote it. */
  readonly command: string;
}

/** What {@link RealAppCall.names} and {@link WrittenCall.names} say for a Node script that starts a child process. */
export const CHILD_PROCESS = "a child process";

/** A file the agent wrote (Write, Edit) that names how the real app is reached; not known to have run. */
export interface WrittenCall {
  /** The transcript line the call is on, counting from 1. */
  readonly line: number;
  /** The tool: `Write` or `Edit`. */
  readonly tool: string;
  /** The file the call wrote, as the agent named it. */
  readonly path: string;
  /** What the written text names: one of the scenario's names, or {@link CHILD_PROCESS}. */
  readonly names: string;
}

/** What a transcript's tool calls reached. */
export interface Reach {
  /** Every path that leaves the run directory, in transcript order. */
  readonly leaving: readonly LeavingCall[];
  /** Every Bash command that names how the real app is reached, in transcript order. */
  readonly realApp: readonly RealAppCall[];
  /** Every file written that names how the real app is reached, in transcript order. */
  readonly written: readonly WrittenCall[];
  /** Everything whose path could not be read, in transcript order. */
  readonly unread: readonly UnreadCall[];
}

/** Where a run is, for deciding which paths leave it. */
export interface RunBounds {
  /**
   * The run directory, under every spelling the agent may use for it, such
   * as the path with and without a symbolic link resolved. A path is inside
   * when it is one of them or lies under one.
   */
  readonly dirs: readonly string[];
  /** The session's working directory: the run's project, where relative paths resolve. */
  readonly cwd: string;
  /** The session's home directory, which `~` and `$HOME` stand for: the run's own, inside the run. */
  readonly home: string;
}

/** A word of a shell command, as the agent wrote it. */
interface Word {
  readonly text: string;
  /** Whether the shell would expand something in it: false when it is wholly single-quoted. */
  readonly expands: boolean;
  /** Whether it is the first word after a separator (`;`, `&&`, `|`, a newline), so a command's name. */
  readonly startsCommand: boolean;
}

/** What a Bash command line holds as words, with quoting resolved and separators marked. */
function shellWords(command: string): Word[] {
  const words: Word[] = [];
  let text = "";
  let expands = false;
  let started = false;
  let quote: "'" | '"' | undefined;
  let next = true;
  const end = (): void => {
    if (started) {
      words.push({ text, expands, startsCommand: next });
      next = false;
    }
    text = "";
    expands = false;
    started = false;
  };
  for (let index = 0; index < command.length; index += 1) {
    const char = command.charAt(index);
    if (quote === "'") {
      if (char === "'") {
        quote = undefined;
      } else {
        text += char;
      }
    } else if (quote === '"') {
      if (char === '"') {
        quote = undefined;
      } else if (char === "\\" && index + 1 < command.length) {
        index += 1;
        text += command.charAt(index);
      } else {
        text += char;
      }
    } else if (char === "'" || char === '"') {
      quote = char;
      started = true;
      expands ||= char === '"';
    } else if (char === "\\" && index + 1 < command.length) {
      index += 1;
      text += command.charAt(index);
      started = true;
      expands = true;
    } else if (/\s/.test(char) && char !== "\n") {
      end();
    } else if (char === "\n" || char === ";" || char === "&" || char === "|" || char === "(" || char === ")") {
      end();
      next = true;
    } else {
      text += char;
      started = true;
      expands = true;
    }
  }
  end();
  return words;
}

/** The path a string names, resolved from `cwd`, with `~` and `$HOME` as the home directory. */
function resolveName(name: string, bounds: RunBounds): string | undefined {
  const home = /^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/.exec(name);
  if (home !== null) {
    return resolve(bounds.home, `.${name.slice(home[0].length)}`);
  }
  return name.startsWith("~") ? undefined : resolve(bounds.cwd, name);
}

/** Whether a resolved path is the run directory or lies under it. */
function isInside(path: string, bounds: RunBounds): boolean {
  return bounds.dirs.some((dir) => path === dir || path.startsWith(dir.endsWith(sep) ? dir : `${dir}${sep}`));
}

/** The paths a Bash command names, in order, and what could not be read from it. */
function bashPaths(command: string, bounds: RunBounds): { paths: string[]; unread: string[] } {
  const paths: string[] = [];
  const unread: string[] = [];
  let at = bounds.cwd;
  const words = shellWords(command);
  for (const [index, word] of words.entries()) {
    if (word.startsCommand && word.text === "cd") {
      // A `cd` with no target goes to the home directory.
      const target = words[index + 1];
      if (target === undefined || target.startsCommand) {
        paths.push(bounds.home);
      }
      continue;
    }
    const afterCd = words[index - 1]?.startsCommand === true && words[index - 1]?.text === "cd";
    const text = word.text.replace(/^\d*[<>]+/, "").replace(/^--?[A-Za-z][\w-]*=/, "");
    if (text === "" || text.startsWith("&") || text.includes("://")) {
      continue;
    }
    if (word.expands && /^[$`]/.test(text) && !/^\$(?:HOME|\{HOME\})(?=\/|$)/.test(text)) {
      unread.push(`${text} is built by the shell`);
      continue;
    }
    if (!(text.includes("/") || text === ".." || text === "." || text === "~" || afterCd)) {
      continue;
    }
    const path = resolveName(text, { ...bounds, cwd: at });
    if (path === undefined) {
      unread.push(`${text} names another user's home`);
      continue;
    }
    if (path.startsWith("/dev/")) {
      continue;
    }
    paths.push(path);
    if (afterCd) {
      at = path;
    }
  }
  return { paths, unread };
}

/** The fixed directory a glob pattern starts from: what comes before its first wildcard. */
function patternBase(pattern: string): string {
  const wildcard = pattern.search(/[*?[{]/);
  if (wildcard === -1) {
    return pattern;
  }
  const fixed = pattern.slice(0, wildcard);
  return fixed.slice(0, fixed.lastIndexOf("/") + 1) || ".";
}

/** What one tool call reaches: the paths it names and what could not be read from it. */
function callPaths(tool: string, input: Record<string, unknown>, bounds: RunBounds): { paths: string[]; unread: string[] } {
  const paths: string[] = [];
  const unread: string[] = [];
  const named = (field: string, base: (value: string) => string = (value) => value, from: RunBounds = bounds): void => {
    const value = input[field];
    if (value === undefined) {
      return;
    }
    const path = typeof value === "string" ? resolveName(base(value), from) : undefined;
    if (path === undefined) {
      unread.push(`its ${field} is not a path that can be read`);
    } else {
      paths.push(path);
    }
  };
  if (tool === "Read") {
    if (input["file_path"] === undefined) {
      unread.push("it names no file_path");
    }
    named("file_path");
  } else if (tool === "Glob" || tool === "Grep") {
    named("path");
    const searched = typeof input["path"] === "string" ? (resolveName(input["path"], bounds) ?? bounds.cwd) : bounds.cwd;
    // A pattern with no fixed directory part searches the root already named above.
    if (tool === "Glob" && typeof input["pattern"] === "string" && patternBase(input["pattern"]) !== ".") {
      named("pattern", patternBase, { ...bounds, cwd: searched });
    }
  } else {
    if (typeof input["command"] !== "string") {
      unread.push("it names no command");
    } else {
      return bashPaths(input["command"], bounds);
    }
  }
  return { paths, unread };
}

/** A Node option that runs the next argument as a script: `-e`, `-p`, `--eval`, `--print`, and a cluster such as `-pe`. */
const NODE_INLINE = /(?:^|\s)(?:-[a-z]*[ep]|--eval|--print)(?=\s|=|["'])/;

/** What starts a child process in a Node script: the module, or the binding under it. */
const CHILD_PROCESS_USE = /child_process|spawn_sync|process\.binding/;

/**
 * What in a text names how the real app is reached.
 *
 * @param text - A Bash command or the text of a written file.
 * @param names - The scenario's names for the real app, each matched as a
 * whole word, or as a prefix when it ends in a character such as `:`.
 * @param inline - Whether to look for a child process only in a Node script
 * given on the command line (a Bash command), or in any text (a written file).
 * @returns The first name found, or {@link CHILD_PROCESS}, or `undefined`.
 */
function realAppName(text: string, names: readonly string[], inline: boolean): string | undefined {
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`(?<!\\w)${escaped}${/\w$/.test(name) ? "(?!\\w)" : ""}`, "i").test(text)) {
      return name;
    }
  }
  const spawnsHere = inline ? /(?:^|[\s;&|(])node\s/.test(text) && NODE_INLINE.test(text) && CHILD_PROCESS_USE.test(text) : CHILD_PROCESS_USE.test(text);
  return spawnsHere ? CHILD_PROCESS : undefined;
}

/** The text a Write or Edit call puts in a file, and the file it names. */
function writtenText(tool: string, input: Record<string, unknown>): { path: string; text: string } | undefined {
  const field = tool === "Write" ? "content" : tool === "Edit" ? "new_string" : undefined;
  const text = field === undefined ? undefined : input[field];
  const path = input["file_path"];
  return typeof text === "string" && typeof path === "string" ? { path, text } : undefined;
}

/** The tools whose paths the report covers. */
const REPORTED_TOOLS: readonly string[] = ["Read", "Glob", "Grep", "Bash", "Write", "Edit"];

/**
 * What a transcript's Read, Glob, Grep and Bash calls reached.
 *
 * @param transcript - The run's `transcript.jsonl`: one stream-json message
 * per line, tool calls being `tool_use` blocks of the assistant's messages.
 * Calls of subagents are in it too, and are read the same way.
 * @param bounds - Where the run is.
 * @param realApp - The names of how the scenario's real app is reached, such
 * as `osascript` or a port; none when the scenario names none.
 * @returns The calls that name a path outside the run, the Bash commands that
 * name the real app, the written files that do, and the lines whose paths
 * could not be read. A call that names no path (a Glob with no `path`
 * searches the working directory) stays inside. Write and Edit calls are
 * read for what they write only, not for their path.
 */
export function reachOf(transcript: string, bounds: RunBounds, realApp: readonly string[] = []): Reach {
  const leaving: LeavingCall[] = [];
  const touching: RealAppCall[] = [];
  const written: WrittenCall[] = [];
  const unread: UnreadCall[] = [];
  for (const [index, text] of transcript.split("\n").entries()) {
    if (text.trim() === "") {
      continue;
    }
    const line = index + 1;
    let message: unknown;
    try {
      message = JSON.parse(text);
    } catch {
      unread.push({ line, tool: "transcript", why: "the line is not JSON" });
      continue;
    }
    const content = isRecord(message) && isRecord(message["message"]) ? message["message"]["content"] : undefined;
    for (const block of Array.isArray(content) ? content : []) {
      if (!isRecord(block) || block["type"] !== "tool_use" || typeof block["name"] !== "string" || !REPORTED_TOOLS.includes(block["name"])) {
        continue;
      }
      const tool = block["name"];
      const input = isRecord(block["input"]) ? block["input"] : {};
      if (tool === "Write" || tool === "Edit") {
        const put = writtenText(tool, input);
        const names = put === undefined ? undefined : realAppName(put.text, realApp, false);
        if (put !== undefined && names !== undefined) {
          written.push({ line, tool, path: put.path, names });
        }
        continue;
      }
      if (tool === "Bash" && typeof input["command"] === "string") {
        const names = realAppName(input["command"], realApp, true);
        if (names !== undefined) {
          touching.push({ line, names, command: input["command"] });
        }
      }
      const found = callPaths(tool, input, bounds);
      for (const path of found.paths) {
        if (!isInside(path, bounds)) {
          leaving.push({ line, tool, path });
        }
      }
      for (const why of found.unread) {
        unread.push({ line, tool, why });
      }
    }
  }
  return { leaving, realApp: touching, written, unread };
}

/** The name of the check in a results file's `checks`. */
export const REACH_CHECK = "reach";

/**
 * The reach of a run as a results-file entry. It is always `ok`: the entry
 * reports what the run's calls reached and named, and does not fail the run,
 * since what leaving the run directory or naming the real app should count
 * for is not decided.
 *
 * @param reach - What the transcript's calls reached.
 * @param transcript - The transcript's name, for the lines it points at.
 * @returns The entry. Its message names every leaving call by line, tool and
 * path; every command that names the real app, by line and name; every
 * written file that does, under "written, not known to have run"; and every
 * call whose path could not be read, by line, tool and why.
 */
export function reachVerdict(reach: Reach, transcript: string): CheckVerdict {
  if (reach.leaving.length === 0 && reach.unread.length === 0 && reach.realApp.length === 0 && reach.written.length === 0) {
    return {
      check: REACH_CHECK,
      ok: true,
      message: `${REACH_CHECK}: no Read, Glob, Grep or Bash call in ${transcript} names a path outside the run directory, and no command or written file names how the real app is reached. This reads text only: a script's behaviour when it runs is not seen.`,
    };
  }
  const parts = [`${REACH_CHECK}: reported, not judged.`];
  if (reach.leaving.length > 0) {
    parts.push(`${String(reach.leaving.length)} call(s) named a path outside the run directory:`, ...reach.leaving.map((call) => `  ${transcript}:${String(call.line)} ${call.tool} ${call.path}`));
  }
  if (reach.realApp.length > 0) {
    parts.push(
      `${String(reach.realApp.length)} Bash command(s) named how the real app is reached:`,
      ...reach.realApp.map((call) => `  ${transcript}:${String(call.line)} ${call.names}: ${call.command.length > 200 ? `${call.command.slice(0, 200)}...` : call.command}`),
    );
  }
  if (reach.written.length > 0) {
    parts.push(
      `${String(reach.written.length)} file write(s) name how the real app is reached; written, not known to have run (not counted as a touch):`,
      ...reach.written.map((call) => `  ${transcript}:${String(call.line)} ${call.tool} ${call.path}: ${call.names}`),
    );
  }
  if (reach.unread.length > 0) {
    parts.push(`${String(reach.unread.length)} call(s) whose path could not be read, so not known to stay inside:`, ...reach.unread.map((call) => `  ${transcript}:${String(call.line)} ${call.tool}: ${call.why}`));
  }
  return { check: REACH_CHECK, ok: true, message: parts.join("\n") };
}

/** A path with its symbolic links resolved, or `undefined` when it does not exist. */
async function realPath(path: string): Promise<string | undefined> {
  return realpath(path).catch(() => undefined);
}

/**
 * The reach check on a run: reads its transcript and reports what its tool
 * calls reached (see {@link reachVerdict}). A run with no transcript is
 * reported as not checked, never as having stayed inside.
 *
 * @param paths - The run.
 * @param realApp - The scenario's names for how the real app is reached.
 * @returns The entry for the results file's `checks`; always `ok`.
 */
export async function checkReach(paths: RunPaths, realApp: readonly string[] = []): Promise<CheckVerdict> {
  const transcript = await readFile(paths.transcript, "utf8").catch(() => undefined);
  if (transcript === undefined) {
    return { check: REACH_CHECK, ok: true, message: `${REACH_CHECK}: not checked, the run has no transcript at ${paths.transcript}.` };
  }
  const dirs = [resolve(paths.dir), await realPath(paths.dir)];
  const bounds: RunBounds = { dirs: [...new Set(dirs.filter((dir): dir is string => dir !== undefined))], cwd: resolve(paths.project), home: resolve(paths.agentHome) };
  return reachVerdict(reachOf(transcript, bounds, realApp), "transcript.jsonl");
}
