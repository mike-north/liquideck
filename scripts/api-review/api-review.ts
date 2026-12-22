/**
 * Review material for a public API change.
 *
 * API Extractor keeps each published package's public API in a committed
 * report, `packages/<name>/etc/<name>.api.md`. When a pull request changes a
 * report, the API reviewer needs three things laid side by side: which
 * exported symbols the report change touches, where each sits in the report
 * at the pull request's head (so a review comment can anchor there), and the
 * TSDoc the source gives each one. This module computes all three from plain
 * text, a unified diff and source files, so it can be tested without GitHub
 * or git. `material.ts` is the command that feeds it a pull request.
 */

/** Matches a committed API Extractor report path, capturing the package directory name. */
const REPORT_PATH = /^packages\/([^/]+)\/etc\/[^/]+\.api\.md$/;

/**
 * Matches the first line of an exported declaration in a report or a source
 * file, capturing the symbol name. Reports are declaration files, so the
 * `declare` keyword may appear; source may export `async` functions.
 */
const EXPORT_DECLARATION =
  /^export\s+(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:interface|type|function|const|let|var|class|enum|namespace)\s+([A-Za-z_$][\w$]*)/;

/**
 * Matches a unified diff hunk header, capturing the new-side start line and
 * the function context git appends: the last unindented line before the
 * hunk, which in a report is the enclosing declaration's first line.
 */
const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@(?: (.*))?$/;

/** Matches a unified diff file header, capturing the new-side path. */
const FILE_HEADER = /^\+\+\+ (?:b\/)?(.+)$/;

/**
 * Keep only the paths that are committed API reports.
 *
 * @param paths - File paths relative to the repository root.
 * @returns The report paths, in the order given.
 */
export function changedReports(paths: readonly string[]): string[] {
  return paths.filter((path) => REPORT_PATH.test(path));
}

/**
 * The package directory name a report belongs to, for example `core` for
 * `packages/core/etc/core.api.md`.
 *
 * @param reportPath - A path accepted by {@link changedReports}.
 * @returns The package directory name.
 * @throws Error when the path is not a report path.
 */
export function packageOfReport(reportPath: string): string {
  const match = REPORT_PATH.exec(reportPath);
  if (match?.[1] === undefined) {
    throw new Error(`${reportPath} is not an API report path`);
  }
  return match[1];
}

/** How one exported symbol appears in a report diff. */
export type SymbolChange = "added" | "removed" | "changed";

/** One exported symbol a report diff touches. */
export interface ChangedSymbol {
  /** The exported name. */
  readonly name: string;
  /** Whether the diff adds, removes, or edits the symbol's declaration. */
  readonly change: SymbolChange;
  /**
   * The line of the symbol's declaration in the report at the head commit,
   * 1-based. Absent for a removed symbol, which has no line at head, and for
   * a symbol whose declaration line lies outside the diff's hunks (a member
   * added to an existing interface, say), where the diff does not say.
   */
  readonly line?: number;
}

/** The symbols one report's diff touches. */
export interface ReportChange {
  /** The report path, relative to the repository root. */
  readonly report: string;
  /** The package directory name, see {@link packageOfReport}. */
  readonly packageName: string;
  /** The touched symbols, in report order. */
  readonly symbols: readonly ChangedSymbol[];
}

/**
 * Which declaration a diff line falls inside, tracked per diff side.
 *
 * A report separates declarations with blank lines, so the enclosing
 * declaration is the last `export` line seen since the last blank line. A
 * hunk that starts inside a declaration does not contain its `export` line;
 * the hunk header's function context names it instead.
 */
interface SideCursor {
  name: string | undefined;
  line: number | undefined;
}

/**
 * Find the exported symbols a unified diff of API reports touches.
 *
 * Only hunks in files that {@link changedReports} accepts are read; other
 * files in the diff are ignored. A symbol whose declaration appears only on
 * the new side is `added`, only on the old side `removed`, and on both
 * `changed`. Edits to a report's import lines or prose are not symbols and
 * are not reported.
 *
 * @param diff - A unified diff, as `git diff` or `gh pr diff` prints it.
 * @returns One entry per report in the diff, in diff order; reports whose
 *   hunks touch no declaration have an empty `symbols` list.
 */
export function parseReportDiff(diff: string): ReportChange[] {
  const changes: ReportChange[] = [];
  let current:
    | {
        report: string;
        touched: Map<string, { old: boolean; new: boolean; line: number | undefined }>;
        /** Declarations the diff shows unchanged on both sides (context lines or a hunk header). */
        existing: Set<string>;
      }
    | undefined;
  let inReport = false;
  let oldCursor: SideCursor = { name: undefined, line: undefined };
  let newCursor: SideCursor = { name: undefined, line: undefined };
  let newLine = 0;
  let afterOldHeader = false;

  const flush = (): void => {
    if (current === undefined) {
      return;
    }
    const symbols: ChangedSymbol[] = [];
    for (const [name, seen] of current.touched) {
      const change: SymbolChange = (seen.old && seen.new) || current.existing.has(name) ? "changed" : seen.new ? "added" : "removed";
      symbols.push(seen.line === undefined ? { name, change } : { name, change, line: seen.line });
    }
    changes.push({ report: current.report, packageName: packageOfReport(current.report), symbols });
    current = undefined;
  };

  for (const rawLine of diff.split("\n")) {
    const fileHeader = afterOldHeader ? FILE_HEADER.exec(rawLine) : null;
    afterOldHeader = rawLine.startsWith("--- ");
    if (fileHeader?.[1] !== undefined) {
      flush();
      const path = fileHeader[1];
      inReport = REPORT_PATH.test(path);
      if (inReport) {
        current = { report: path, touched: new Map(), existing: new Set() };
      }
      continue;
    }
    if (!inReport || current === undefined) {
      continue;
    }
    const hunk = HUNK_HEADER.exec(rawLine);
    if (hunk?.[1] !== undefined) {
      newLine = Number(hunk[1]) - 1;
      // The header's context is the enclosing declaration when the hunk opens
      // inside one; its line number is not in the diff.
      const enclosing = EXPORT_DECLARATION.exec(hunk[2] ?? "")?.[1];
      oldCursor = { name: enclosing, line: undefined };
      newCursor = { name: enclosing, line: undefined };
      if (enclosing !== undefined) current.existing.add(enclosing);
      continue;
    }
    if (rawLine.startsWith("diff --git") || rawLine.startsWith("--- ") || rawLine.startsWith("index ")) {
      continue;
    }
    const marker = rawLine[0];
    const text = rawLine.slice(1);
    const onOld = marker === " " || marker === "-";
    const onNew = marker === " " || marker === "+";
    if (onNew) {
      newLine += 1;
    }
    if (text.trim() === "") {
      if (onOld) oldCursor = { name: undefined, line: undefined };
      if (onNew) newCursor = { name: undefined, line: undefined };
      continue;
    }
    if (text.startsWith("//")) {
      // An unindented comment (`// @public`) opens the next declaration, so
      // whatever the cursor held from the hunk header has ended.
      if (onOld) oldCursor = { name: undefined, line: undefined };
      if (onNew) newCursor = { name: undefined, line: undefined };
      continue;
    }
    const declaration = EXPORT_DECLARATION.exec(text);
    if (declaration?.[1] !== undefined) {
      if (onOld) oldCursor = { name: declaration[1], line: undefined };
      if (onNew) newCursor = { name: declaration[1], line: newLine };
      if (marker === " ") current.existing.add(declaration[1]);
    }
    if (marker === "-" && oldCursor.name !== undefined) {
      const seen = current.touched.get(oldCursor.name) ?? { old: false, new: false, line: undefined };
      seen.old = true;
      current.touched.set(oldCursor.name, seen);
    }
    if (marker === "+" && newCursor.name !== undefined) {
      const seen = current.touched.get(newCursor.name) ?? { old: false, new: false, line: undefined };
      seen.new = true;
      seen.line ??= newCursor.line;
      current.touched.set(newCursor.name, seen);
    }
    if (marker === " " && newCursor.name !== undefined) {
      const seen = current.touched.get(newCursor.name);
      if (seen !== undefined) {
        seen.line ??= newCursor.line;
      }
    }
  }
  flush();
  return changes;
}

/** Where a symbol is declared in source and what its doc comment says. */
export interface SymbolSource {
  /** The source file path, as given to {@link findSymbolSources}. */
  readonly file: string;
  /** The declaration's first line, trimmed. */
  readonly declaration: string;
  /**
   * The TSDoc block immediately above the declaration, verbatim, or absent
   * when the declaration has none.
   */
  readonly tsdoc?: string;
}

/**
 * Find an exported symbol's declaration and TSDoc in one source file.
 *
 * The doc comment must be the block comment directly above the declaration,
 * with nothing but whitespace between; that is what API Extractor attaches to
 * the symbol.
 *
 * @param source - The file contents.
 * @param name - The exported symbol name.
 * @returns The declaration and its doc comment, or `undefined` when the file
 *   does not export the symbol.
 */
export function findSymbolSource(source: string, name: string): Omit<SymbolSource, "file"> | undefined {
  const lines = source.split("\n");
  const declarationLine = lines.findIndex((line) => {
    const match = EXPORT_DECLARATION.exec(line);
    return match?.[1] === name;
  });
  if (declarationLine === -1) {
    return undefined;
  }
  const declaration = (lines[declarationLine] ?? "").trim();
  let end = declarationLine - 1;
  while (end >= 0 && (lines[end] ?? "").trim() === "") {
    end -= 1;
  }
  if (end < 0 || !(lines[end] ?? "").trim().endsWith("*/")) {
    return { declaration };
  }
  let start = end;
  while (start >= 0 && !(lines[start] ?? "").trim().startsWith("/**")) {
    start -= 1;
  }
  if (start < 0) {
    return { declaration };
  }
  return { declaration, tsdoc: lines.slice(start, end + 1).join("\n") };
}

/** Matches `export { a, type B, c as D } from "./m.js"` (with or without `type`), capturing the specifier list and the module. */
const NAMED_REEXPORT = /export\s+(?:type\s+)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/g;

/** Matches `export * from "./m.js"`, capturing the module. */
const STAR_REEXPORT = /export\s+\*\s*from\s*["']([^"']+)["']/g;

/**
 * Resolve a relative module specifier, as written in a source file, to the
 * path of the `.ts` file in `sources` it names.
 *
 * @returns The path, or `undefined` when the specifier is not relative or no
 *   such file is in `sources`.
 */
function resolveModule(from: string, specifier: string, sources: ReadonlyMap<string, string>): string | undefined {
  if (!specifier.startsWith(".")) {
    return undefined;
  }
  const segments = from.split("/").slice(0, -1);
  for (const part of specifier.split("/")) {
    if (part === "..") segments.pop();
    else if (part !== ".") segments.push(part);
  }
  const base = segments.join("/").replace(/\.[cm]?js$/, "");
  return [`${base}.ts`, `${base}/index.ts`].find((candidate) => sources.has(candidate));
}

/**
 * Find where a file's exported `name` is declared, following re-exports.
 *
 * A declaration in the file itself wins; otherwise the named and `export *`
 * re-exports are followed, so the result is the declaration a consumer
 * importing `name` from the file gets, not any other declaration that happens
 * to share the name.
 */
function resolveExport(
  file: string,
  name: string,
  sources: ReadonlyMap<string, string>,
  visited: Set<string>,
): SymbolSource | undefined {
  const key = `${file}\0${name}`;
  const source = sources.get(file);
  if (source === undefined || visited.has(key)) {
    return undefined;
  }
  visited.add(key);
  const own = findSymbolSource(source, name);
  if (own !== undefined) {
    return { file, ...own };
  }
  for (const [, specifiers = "", module = ""] of source.matchAll(NAMED_REEXPORT)) {
    for (const specifier of specifiers.split(",")) {
      const [local, exported] = specifier
        .trim()
        .replace(/^type\s+/, "")
        .split(/\s+as\s+/);
      if ((exported ?? local) !== name || local === undefined || local === "") {
        continue;
      }
      const target = resolveModule(file, module, sources);
      const found = target === undefined ? undefined : resolveExport(target, local, sources, visited);
      if (found !== undefined) {
        return found;
      }
    }
  }
  for (const [, module = ""] of source.matchAll(STAR_REEXPORT)) {
    const target = resolveModule(file, module, sources);
    const found = target === undefined ? undefined : resolveExport(target, name, sources, visited);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

/**
 * Locate each symbol's declaration across a package's source files.
 *
 * A name can be declared in more than one file (an internal type and the
 * public one it shadows), so the declaration shown is the one the package
 * exports: the one reached by following the entry file's re-exports. Only a
 * name the entry file does not export at all (another entry point's symbol)
 * falls back to the first file in `sources` that declares it.
 *
 * @param sources - Source file contents keyed by path.
 * @param names - The exported symbols to find.
 * @param entry - The path, in `sources`, of the package's entry file.
 * @returns For each name, its source and TSDoc, or `undefined` when no file
 *   exports it (a re-export of another package's symbol, for instance).
 */
export function findSymbolSources(
  sources: ReadonlyMap<string, string>,
  names: readonly string[],
  entry: string,
): Map<string, SymbolSource | undefined> {
  const found = new Map<string, SymbolSource | undefined>();
  for (const name of names) {
    let result = resolveExport(entry, name, sources, new Set());
    if (result === undefined) {
      for (const [file, source] of sources) {
        const located = findSymbolSource(source, name);
        if (located !== undefined) {
          result = { file, ...located };
          break;
        }
      }
    }
    found.set(name, result);
  }
  return found;
}

/** Everything the reviewer reads about one pull request's API change. */
export interface ReviewMaterial {
  /** The pull request number. */
  readonly pr: number;
  /** The pull request title. */
  readonly title: string;
  /** The pull request description, verbatim. */
  readonly body: string;
  /** The head commit the reports and sources were read at. */
  readonly headSha: string;
  /** The ticket (issue) the pull request closes, when its description names one. */
  readonly ticket?: { readonly number: number; readonly title: string; readonly body: string };
  /** The unified diff of the changed reports only. */
  readonly reportDiff: string;
  /** The symbols each report change touches. */
  readonly changes: readonly ReportChange[];
  /** Each touched symbol's source and TSDoc at head, keyed by symbol name. */
  readonly sources: ReadonlyMap<string, SymbolSource | undefined>;
  /** Every package's full report at head, keyed by report path, for consistency checks. */
  readonly reportsAtHead: ReadonlyMap<string, string>;
}

/**
 * The issue number a pull request description closes, from a `Closes #N`
 * line, or `undefined` when there is none.
 *
 * @param body - The pull request description.
 * @returns The issue number.
 */
export function closedIssue(body: string): number | undefined {
  const match = /\b(?:closes|fixes|resolves)\s+#(\d+)/i.exec(body);
  return match?.[1] === undefined ? undefined : Number(match[1]);
}

/**
 * Lay the material out as one Markdown document for the reviewer to read.
 *
 * @param material - What {@link ReviewMaterial} describes.
 * @returns Markdown.
 */
export function renderMaterial(material: ReviewMaterial): string {
  const out: string[] = [];
  out.push(`# API review material for #${String(material.pr)}: ${material.title}`, "");
  out.push(`Head commit: \`${material.headSha}\``, "");
  out.push("## Changed symbols", "");
  for (const change of material.changes) {
    out.push(`### \`${change.report}\` (@liquideck/${change.packageName})`, "");
    if (change.symbols.length === 0) {
      out.push("No exported declaration touched (imports or prose only).", "");
      continue;
    }
    for (const symbol of change.symbols) {
      const where = symbol.line === undefined ? "" : ` at line ${String(symbol.line)}`;
      out.push(`- \`${symbol.name}\`: ${symbol.change}${where}`);
    }
    out.push("");
  }
  out.push("## Report diff", "", "```diff", material.reportDiff.trimEnd(), "```", "");
  out.push("## TSDoc of changed symbols, at head", "");
  for (const [name, source] of material.sources) {
    out.push(`### \`${name}\``, "");
    if (source === undefined) {
      out.push("Not declared in this package's source (re-exported, or removed).", "");
      continue;
    }
    out.push(`Declared in \`${source.file}\`:`, "", "```ts");
    if (source.tsdoc !== undefined) {
      out.push(source.tsdoc);
    } else {
      out.push("// (no TSDoc)");
    }
    out.push(source.declaration, "```", "");
  }
  out.push("## Pull request description", "", material.body.trimEnd(), "");
  if (material.ticket !== undefined) {
    out.push(`## Ticket #${String(material.ticket.number)}: ${material.ticket.title}`, "", material.ticket.body.trimEnd(), "");
  }
  out.push("## Every API report at head", "");
  for (const [path, contents] of material.reportsAtHead) {
    out.push(`### \`${path}\``, "", contents.trimEnd(), "");
  }
  return out.join("\n");
}
