/**
 * The lines the intent share scrutinizes, and the lines it sets aside.
 *
 * The intent share (`docs/legibility-phase.md`, "Measurement") reads the
 * diff an agent left line by line. Lines nobody would stop on in a review
 * are set aside; every remaining line is then classed by hand as intent or
 * plumbing. Setting aside is mechanical, so it is done here, the same way on
 * every new run, and the judge classes only what is left. Historical
 * results retain the rules and counts used when they were recorded.
 *
 * The rules are the study's (`measure/scrutinized.py` in the paradigm
 * study, with the openings it set aside by hand): blank lines, comments,
 * imports and re-exports, declaration and opening lines, arrow and handler
 * openings with nothing after the brace (`show: (it) => (`, or the object
 * form's `show: (it) => Ring({`), test-block
 * openings, and lines that only close (`] as const` included). Written
 * as JSX, a tree costs lines that open and close elements, which the
 * object form writes inside one call, so the JSX rules of the simplification
 * pass (section 5) set those aside too, or JSX would be penalised for its
 * closing tags:
 *
 * - a lone opening tag (`<Ring`), a tag with no attributes (`<g>`, `<>`),
 *   a closing tag (`</g>`, `</>`), and `/>` or `>` alone;
 * - `return (`, `) : (`, and `return Ring({`, the object form's opening.
 *
 * An element with an attribute on its line (`<Ring color="#fff"`, or
 * `text={left}` alone on a line) is counted: the attribute is what the
 * line says.
 *
 * Intent-share analysis opens regular code files from the regular-file diff.
 * The added lines come from `git diff --no-index`, which runs outside any
 * seal, so nothing but the two files decides what it prints: it starts in
 * an empty directory of its own, under which no repository is looked for,
 * with an environment of its own, no system, user or repository
 * configuration and no attributes, and with external diff drivers and
 * text conversion off.
 */

import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

import ts from "typescript";

import { changedRegularFilePaths } from "../fixtures/workdir.ts";

const run = promisify(execFile);

/** One set-aside rule: what it sets aside, and the pattern of such a line. */
interface Rule {
  readonly what: string;
  readonly pattern: RegExp;
}

/** Line-local set-aside rules; complete static imports are handled by syntax. */
export const SET_ASIDE: readonly Rule[] = [
  { what: "blank", pattern: /^\s*$/ },
  { what: "comment", pattern: /^\s*(\/\/|\/\*|\*)/ },
  { what: "re-export", pattern: /^\s*export\s*(\*|\{.*\})\s*(from\b.*)?;?\s*$/ },
  { what: "declaration", pattern: /^\s*(export\s+)?(const|let)\s+[\w{}\s,[\]]+(:\s*[^=]+)?=\s*[\w.]+\(\{\s*$/ },
  { what: "declaration", pattern: /^\s*(export\s+)?(default\s+)?(async\s+)?function\b.*\{\s*$/ },
  { what: "declaration", pattern: /^\s*(export\s+)?(interface|type)\s+\w+.*[{=]\s*$/ },
  { what: "declaration", pattern: /^\s*(export\s+default\s+)?\w+\(\{\s*$/ },
  { what: "opening", pattern: /^\s*return\s+\w+\(\{\s*$/ },
  { what: "opening", pattern: /^\s*return\s*\(\s*$/ },
  { what: "test block", pattern: /^\s*(describe|it|test)\(.*\{\s*$/ },
  { what: "arrow opening", pattern: /^\s*(\w+\s*:\s*)?(async\s+)?(\([^)]*\)|\w+)\s*=>\s*(\w+\(\{|[({])\s*$/ },
  { what: "jsx opening", pattern: /^\s*<[A-Za-z][\w.]*\s*$/ },
  { what: "jsx opening", pattern: /^\s*<([A-Za-z][\w.]*)?>\s*$/ },
  { what: "jsx closing", pattern: /^\s*<\/([A-Za-z][\w.]*)?>[\s,;)]*$/ },
  { what: "jsx closing", pattern: /^\s*\/?>[\s,;)]*$/ },
  { what: "closing", pattern: /^\s*\)\s*:\s*\(\s*$/ },
  { what: "closing", pattern: /^\s*[\]})]+[,;)\]}]*\s*$/ },
  { what: "closing", pattern: /^\s*[\]})]+\s*as const[,;)]*\s*$/ },
];

/**
 * Why a standalone line is set aside, or `undefined` when it is scrutinized.
 * An isolated line has no surrounding source context, so its static import
 * syntax is read as TypeScript. Whole-file selection instead determines
 * imports from the file's syntax and applies only the line-local rules.
 *
 * @param line - One line of source, without its line break.
 */
export function setAside(line: string): string | undefined {
  if (/^\s*import\b/.test(line) && withoutImports("line.ts", line).trim() === "") {
    return "import";
  }
  return lineSetAside(line);
}

/**
 * Classify only what the line-local rules can decide. Once whole-file
 * parsing has masked actual imports, remaining import-looking text may
 * belong to JSX or a template and must not be parsed as a declaration.
 */
function lineSetAside(line: string): string | undefined {
  return SET_ASIDE.find((rule) => rule.pattern.test(line))?.what;
}

/**
 * Mask complete static import declarations, preserving line breaks and
 * offsets. The whole file supplies context even when a diff adds only an
 * import member. Imports inside ambient module or namespace bodies belong
 * to the same set-aside contract as top-level imports. Parsing syntax
 * executes and resolves nothing; dynamic
 * imports and customization beside a static import remain available for
 * scrutiny. Comments outside the declaration retain the usual line rules.
 */
function withoutImports(file: string, text: string): string {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
  const parts: string[] = [];
  let end = 0;
  /** Visit actual import nodes in source order, without treating embedded text as declarations. */
  function maskImports(node: ts.Node): void {
    if (ts.isImportDeclaration(node) || ts.isImportEqualsDeclaration(node)) {
      const start = node.getStart(source);
      parts.push(text.slice(end, start), text.slice(start, node.end).replace(/[^\r\n]/g, " "));
      end = node.end;
      return;
    }
    ts.forEachChild(node, maskImports);
  }
  maskImports(source);
  parts.push(text.slice(end));
  return parts.join("");
}

/** A scrutinized line: where it is, and what it says. */
export interface ScrutinizedLine {
  /** `file:line`, the file relative to the project. */
  readonly location: string;
  /** The line as written. */
  readonly line: string;
}

/** The git that diffs: the system's, by its path, so no `PATH` chooses another. */
const GIT = "/usr/bin/git";

/**
 * The environment `git diff --no-index` runs in: the system's `PATH`, a home
 * with nothing in it, no system or user configuration and no system
 * attributes, no repository looked for above its working directory, and
 * the C locale. Nothing of the scorer's environment, so no `GIT_DIR`,
 * `GIT_CONFIG_*` or `GIT_EXTERNAL_DIFF` reaches it.
 *
 * @param workDir - Its working directory, empty, which is also its home.
 */
export function gitDiffEnv(workDir: string): Record<string, string> {
  return {
    PATH: "/usr/bin:/bin",
    HOME: workDir,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_ATTR_NOSYSTEM: "1",
    GIT_CEILING_DIRECTORIES: dirname(workDir),
    LC_ALL: "C",
  };
}

/** The added side of `git diff --no-index` from one file to another, run as the module comment says. */
async function gitDiff(baseline: string, project: string): Promise<string> {
  const workDir = await mkdtemp(join(tmpdir(), "liquideck-git-diff-"));
  try {
    return await run(GIT, ["-c", "core.attributesFile=/dev/null", "diff", "--no-index", "--no-color", "--no-ext-diff", "--no-textconv", "-U0", "--", baseline, project], { cwd: workDir, env: gitDiffEnv(workDir) }).then(
      ({ stdout }) => stdout,
      // It exits 1 when the files differ, which is the case it is run for.
      (error: unknown) => (error as { stdout?: string }).stdout ?? "",
    );
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

/** The files whose lines the intent share reads: code, never data, lockfiles or prose. */
const CODE_FILE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

/**
 * The lines an agent added to a file: every line of a new file, or the
 * added side of `git diff --no-index` against the baseline's copy.
 *
 * @returns Each added line with its number in the project's file.
 */
async function addedLines(baseline: string | undefined, project: string, text: string): Promise<{ number: number; line: string }[]> {
  const lines = text.split("\n");
  if (text.endsWith("\n")) {
    lines.pop();
  }
  if (baseline === undefined) {
    return lines.map((line, index) => ({ number: index + 1, line }));
  }
  const diff = await gitDiff(baseline, project);
  const added: { number: number; line: string }[] = [];
  for (const hunk of diff.matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)) {
    const start = Number(hunk[1]);
    const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
    for (let number = start; number < start + count; number++) {
      added.push({ number, line: lines[number - 1] ?? "" });
    }
  }
  return added;
}

/**
 * Every scrutinized line of the change an agent left: the lines it added
 * to code files, minus those the rules set aside.
 *
 * @param baselineDir - The project as the agent first saw it.
 * @param projectDir - The project as the agent left it.
 * @returns The lines the judge classes as intent or plumbing, file by file.
 */
export async function scrutinizedLines(baselineDir: string, projectDir: string): Promise<ScrutinizedLine[]> {
  const changes = await changedRegularFilePaths(baselineDir, projectDir);
  const files = [...changes.added.map((path) => ({ path, isNew: true })), ...changes.modified.map((path) => ({ path, isNew: false }))]
    .filter(({ path }) => CODE_FILE.test(path))
    .sort((a, b) => a.path.localeCompare(b.path));
  const result: ScrutinizedLine[] = [];
  for (const { path, isNew } of files) {
    const project = join(projectDir, path);
    const text = await readFile(project, "utf8");
    const remaining = withoutImports(path, text).split("\n");
    for (const { number, line } of await addedLines(isNew ? undefined : join(baselineDir, path), project, text)) {
      if (lineSetAside(remaining[number - 1] ?? line) === undefined) {
        result.push({ location: `${path}:${String(number)}`, line });
      }
    }
  }
  return result;
}
