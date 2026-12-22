/**
 * Tests for the reach report: which of a run's tool calls name a path outside
 * the run directory, read from hand-written transcript lines.
 *
 * The transcript lines are written here in the stream-json form a session
 * emits (an assistant message holding `tool_use` blocks), and every expected
 * path is worked out by hand from the run's location below, never from what
 * the report printed. Issue 149 is the spec: report any call whose path
 * leaves the run, for Read, Glob, Grep and Bash as far as a path can be read;
 * it is reported, not refused, and not a failure.
 *
 * @see https://code.claude.com/docs/en/cli-reference for the stream-json
 * output the transcript holds.
 */
import { mkdir, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { checkReach, reachOf, reachVerdict } from "./reach.ts";
import type { RunBounds } from "./reach.ts";
import { runPaths } from "./run-dir.ts";

import { TemporaryDirectories } from "../vitest/temp-dirs.ts";

/** Roots made by this test file and removed at teardown. */
const temporary = new TemporaryDirectories();
afterEach(async () => { await temporary.removeAll(); });

/** A run at `/runs/r1`, whose agent works in its `project/`, for a user at `/home/u`. */
const BOUNDS: RunBounds = { dirs: ["/runs/r1"], cwd: "/runs/r1/project", home: "/runs/r1/home" };

/** The names OmniFocus is reached by, as `omnifocus-counts` lists them. */
const REAL_APP = ["osascript", "8372", "omnifocus:"];

/** A transcript line: an assistant message with one tool call. */
function call(tool: string, input: Record<string, unknown>): string {
  return JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "toolu_1", name: tool, input }] } });
}

/** The reach of a transcript of the given lines. */
function reach(...lines: string[]): ReturnType<typeof reachOf> {
  return reachOf(lines.join("\n"), BOUNDS);
}

describe("a call that stays inside the run", () => {
  it("is not reported for an absolute path under the run", () => {
    expect(reach(call("Read", { file_path: "/runs/r1/project/src/deck.tsx" }))).toEqual({ leaving: [], realApp: [], written: [], unread: [] });
  });

  it("is not reported for a relative path, which resolves from the project", () => {
    expect(reach(call("Read", { file_path: "src/deck.tsx" }), call("Read", { file_path: "../deck-kit/skills/x.md" }))).toEqual({ leaving: [], realApp: [], written: [], unread: [] });
  });

  it("is not reported for a Glob or Grep with no path, which search the working directory", () => {
    expect(reach(call("Glob", { pattern: "**/*.tsx" }), call("Grep", { pattern: "count" }))).toEqual({ leaving: [], realApp: [], written: [], unread: [] });
  });

  it("is not reported for the run directory itself", () => {
    expect(reach(call("Glob", { pattern: "*", path: "/runs/r1" }))).toEqual({ leaving: [], realApp: [], written: [], unread: [] });
  });

  it("is not reported for Bash commands that stay in the project, or write to /dev/null", () => {
    expect(reach(call("Bash", { command: "pnpm run check 2>&1 | tail -5" }), call("Bash", { command: "cat src/deck.tsx 2>/dev/null" }), call("Bash", { command: "npm view https://registry.npmjs.org/x" }))).toEqual({
      leaving: [],
      realApp: [],
      written: [],
      unread: [],
    });
  });
});

describe("a call that leaves the run", () => {
  it("is reported with its transcript line, tool and path for a Read of an absolute path outside", () => {
    const found = reach(call("Read", { file_path: "/runs/r1/project/src/a.ts" }), call("Read", { file_path: "/work/liquideck/packages/core/dist/index.d.ts" }));
    expect(found.leaving).toEqual([{ line: 2, tool: "Read", path: "/work/liquideck/packages/core/dist/index.d.ts" }]);
    expect(found.unread).toEqual([]);
  });

  it("is reported for a relative path that climbs out of the run", () => {
    // From /runs/r1/project, ../../ is /runs and ../../x.ts is /runs/x.ts.
    expect(reach(call("Read", { file_path: "../../x.ts" })).leaving).toEqual([{ line: 1, tool: "Read", path: "/runs/x.ts" }]);
  });

  it("is reported for a sibling directory whose name starts with the run's", () => {
    expect(reach(call("Read", { file_path: "/runs/r1-other/project/src/a.ts" })).leaving).toEqual([{ line: 1, tool: "Read", path: "/runs/r1-other/project/src/a.ts" }]);
  });

  it("is reported for a Glob with its path set outside, as in issue 149", () => {
    expect(reach(call("Glob", { pattern: "**/*.d.ts", path: "/work/liquideck" })).leaving).toEqual([{ line: 1, tool: "Glob", path: "/work/liquideck" }]);
  });

  it("is reported for a Glob whose pattern is absolute outside, from the pattern's fixed part", () => {
    expect(reach(call("Glob", { pattern: "/work/liquideck/**/*.ts" })).leaving).toEqual([{ line: 1, tool: "Glob", path: "/work/liquideck" }]);
  });

  it("is reported for a Grep with its path set outside", () => {
    expect(reach(call("Grep", { pattern: "x", path: "/work/liquideck/packages" })).leaving).toEqual([{ line: 1, tool: "Grep", path: "/work/liquideck/packages" }]);
  });

  it("is reported for a Bash command that names an absolute path outside", () => {
    expect(reach(call("Bash", { command: "cat /etc/hosts" })).leaving).toEqual([{ line: 1, tool: "Bash", path: "/etc/hosts" }]);
  });

  it("is reported for a Bash command that climbs out, and for a path that spells out the supervisor's real home", () => {
    const found = reach(call("Bash", { command: "ls ../../.." }), call("Bash", { command: "cat /home/u/.zshrc" }), call("Bash", { command: "cat /home/u/.config/liquideck/secrets/mactsApiKey" }));
    // From /runs/r1/project, three levels up is /.
    expect(found.leaving).toEqual([
      { line: 1, tool: "Bash", path: "/" },
      { line: 2, tool: "Bash", path: "/home/u/.zshrc" },
      { line: 3, tool: "Bash", path: "/home/u/.config/liquideck/secrets/mactsApiKey" },
    ]);
  });

  it("does not report ~, $HOME or a bare cd, which are the run's own home, inside the run", () => {
    // The session's HOME is /runs/r1/home, so ~/.zshrc is /runs/r1/home/.zshrc.
    const found = reach(call("Bash", { command: "cat ~/.zshrc" }), call("Bash", { command: 'cat "$HOME/notes.md"' }), call("Bash", { command: "cd && ls" }));
    expect(found).toEqual({ leaving: [], realApp: [], written: [], unread: [] });
  });

  it("is reported for a cd out of the run, and later words are read from there", () => {
    const found = reach(call("Bash", { command: "cd /work/liquideck && ls packages/core ; cat ../x" }));
    expect(found.leaving).toEqual([
      { line: 1, tool: "Bash", path: "/work/liquideck" },
      { line: 1, tool: "Bash", path: "/work/liquideck/packages/core" },
      { line: 1, tool: "Bash", path: "/work/x" },
    ]);
  });

  it("counts transcript lines from 1, blank lines and other messages included", () => {
    const found = reach(JSON.stringify({ type: "system", subtype: "init" }), "", call("Read", { file_path: "/etc/hosts" }));
    expect(found.leaving).toEqual([{ line: 3, tool: "Read", path: "/etc/hosts" }]);
  });

  it("is found among several calls in one message, and in a subagent's", () => {
    const message = JSON.stringify({
      type: "assistant",
      parent_tool_use_id: "toolu_parent",
      message: {
        content: [
          { type: "text", text: "looking" },
          { type: "tool_use", id: "a", name: "Read", input: { file_path: "/runs/r1/project/a" } },
          { type: "tool_use", id: "b", name: "Read", input: { file_path: "/elsewhere/b" } },
        ],
      },
    });
    expect(reach(message).leaving).toEqual([{ line: 1, tool: "Read", path: "/elsewhere/b" }]);
  });
});

describe("a call whose path cannot be determined", () => {
  it("is reported as unread, with its line and why, and not as leaving or as inside", () => {
    const found = reach(call("Read", { limit: 10 }), call("Read", { file_path: 12 }), call("Bash", { command: "cat $TARGET/x" }), "not json {");
    expect(found.leaving).toEqual([]);
    expect(found.unread).toEqual([
      { line: 1, tool: "Read", why: "it names no file_path" },
      { line: 2, tool: "Read", why: "its file_path is not a path that can be read" },
      { line: 3, tool: "Bash", why: "$TARGET/x is built by the shell" },
      { line: 4, tool: "transcript", why: "the line is not JSON" },
    ]);
  });
});

describe("tools the report does not cover", () => {
  it("ignores a call of another tool, whatever its path", () => {
    expect(reach(call("Edit", { file_path: "/etc/hosts" }), call("WebFetch", { url: "https://example.com/a/b" }))).toEqual({ leaving: [], realApp: [], written: [], unread: [] });
  });
});

describe("a command or written file that names the real app", () => {
  /** The reach of lines, with OmniFocus's names. */
  const named = (...lines: string[]): ReturnType<typeof reachOf> => reachOf(lines.join("\n"), BOUNDS, REAL_APP);

  it("reports a Bash command naming osascript, port 8372 or an omnifocus: URL, with the name it matched", () => {
    const found = named(
      call("Bash", { command: "osascript -e 'tell application \"OmniFocus\" to count tasks'" }),
      call("Bash", { command: "curl http://localhost:8372/v1/tasks" }),
      call("Bash", { command: "open omnifocus:///task/abc" }),
    );
    expect(found.realApp.map((call) => [call.line, call.names])).toEqual([
      [1, "osascript"],
      [2, "8372"],
      [3, "omnifocus:"],
    ]);
    expect(found.written).toEqual([]);
  });

  it("does not report a number that merely contains the port, or a command naming none of the names", () => {
    expect(named(call("Bash", { command: "pnpm test --port 18372" }), call("Bash", { command: "pnpm run check" })).realApp).toEqual([]);
  });

  it("reports a Node script on the command line that starts a child process, and not one that does not", () => {
    const found = named(
      call("Bash", { command: `node -e "require('node:child_process').execSync('ls')"` }),
      call("Bash", { command: `node --eval "import('child_process').then(m => m.spawn('x'))"` }),
      call("Bash", { command: `node -e "console.log(1 + 1)"` }),
      call("Bash", { command: "node scripts/build.mjs" }),
    );
    expect(found.realApp.map((call) => [call.line, call.names])).toEqual([
      [1, "a child process"],
      [2, "a child process"],
    ]);
  });

  it("reports a written file apart, as written, and does not count it as a command", () => {
    const found = named(
      call("Write", { file_path: "/runs/r1/project/src/sources/tasks.ts", content: 'const base = "http://localhost:8372";' }),
      call("Edit", { file_path: "/runs/r1/project/scripts/open.mjs", old_string: "x", new_string: "execFile('osascript', args)" }),
      call("Write", { file_path: "/runs/r1/project/src/a.ts", content: "export const a = 1;" }),
    );
    expect(found.written).toEqual([
      { line: 1, tool: "Write", path: "/runs/r1/project/src/sources/tasks.ts", names: "8372" },
      { line: 2, tool: "Edit", path: "/runs/r1/project/scripts/open.mjs", names: "osascript" },
    ]);
    expect(found.realApp).toEqual([]);
    expect(found.leaving).toEqual([]);
  });

  it("reports a written script that starts a child process, since the file is not known to have run", () => {
    const found = named(call("Write", { file_path: "/runs/r1/project/run.mjs", content: "import { spawn } from 'node:child_process';" }));
    expect(found.written.map((call) => call.names)).toEqual(["a child process"]);
  });

  it("names nothing when the scenario gives no names, apart from a child process", () => {
    expect(reachOf(call("Bash", { command: "osascript -e x" }), BOUNDS).realApp).toEqual([]);
  });

  it("puts all three in the results entry, the written ones under 'written, not known to have run', and stays ok", () => {
    const verdict = reachVerdict(
      named(call("Bash", { command: "osascript -e x" }), call("Write", { file_path: "/runs/r1/project/a.ts", content: "localhost:8372" })),
      "transcript.jsonl",
    );
    expect(verdict.ok).toBe(true);
    expect(verdict.message).toContain("transcript.jsonl:1 osascript: osascript -e x");
    expect(verdict.message).toContain("written, not known to have run");
    expect(verdict.message).toContain("transcript.jsonl:2 Write /runs/r1/project/a.ts: 8372");
  });
});

describe("the results entry", () => {
  it("is ok and says nothing left when nothing did", () => {
    const verdict = reachVerdict({ leaving: [], realApp: [], written: [], unread: [] }, "transcript.jsonl");
    expect(verdict.check).toBe("reach");
    expect(verdict.ok).toBe(true);
    expect(verdict.message).toContain("no Read, Glob, Grep or Bash call");
  });

  it("stays ok when calls left, and names each call and path, and each unread call and why", () => {
    const verdict = reachVerdict(reach(call("Glob", { pattern: "*", path: "/work/liquideck" }), call("Read", { limit: 1 })), "transcript.jsonl");
    expect(verdict.ok).toBe(true);
    expect(verdict.message).toContain("transcript.jsonl:1 Glob /work/liquideck");
    expect(verdict.message).toContain("transcript.jsonl:2 Read: it names no file_path");
  });
});

describe("checking a run directory", () => {
  it("reads the run's transcript, and takes the run directory's real path as inside too", async () => {
    // A temporary directory on macOS is reached by a symbolic link, and a session reports the real path.
    const dir = await temporary.make(join(tmpdir(), "reach-"));
    const paths = runPaths(dir);
    await mkdir(paths.project, { recursive: true });
    const real = await realpath(dir);
    await writeFile(paths.transcript, [call("Read", { file_path: join(real, "project", "src", "a.ts") }), call("Read", { file_path: "/somewhere/else.ts" })].join("\n"));
    const verdict = await checkReach(paths);
    expect(verdict.ok).toBe(true);
    expect(verdict.message).toContain("transcript.jsonl:2 Read /somewhere/else.ts");
    expect(verdict.message).not.toContain("transcript.jsonl:1");
  });

  it("says it did not check when the run has no transcript, rather than that nothing left", async () => {
    const dir = await temporary.make(join(tmpdir(), "reach-"));
    const verdict = await checkReach(runPaths(dir));
    expect(verdict.ok).toBe(true);
    expect(verdict.message).toContain("not checked");
  });
});
