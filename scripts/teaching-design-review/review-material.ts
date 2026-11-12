/**
 * Committed evidence for teaching and design reviews. Path selection is
 * mechanical; whether a research document proposes a concept is a reading
 * decision left to the skill. No command here fetches or changes a checkout.
 */
import { closedIssue } from "../api-review/api-review.ts";

/**
 * Command runners in the repository being reviewed; failures must propagate.
 * @internal
 */
export interface Tools {
  /** Run the hosting CLI with the repository already selected. */
  readonly gh: (...args: string[]) => string;
  /** Read local committed objects, never the working tree's file contents. */
  readonly git: (...args: string[]) => string;
}

/**
 * A live PR or an explicitly bounded, offline historical comparison.
 * @internal
 */
export type Request =
  { readonly pr: number } | { readonly base: string; readonly head: string };

/** Candidate responsibilities, before the skill reads research for intent. */
interface Selection {
  /** All deck-kit changes count, including deletions and non-prose files. */
  readonly teaching: readonly string[];
  /** Only surviving research documents can contain a new or changed proposal. */
  readonly design: readonly string[];
}

/**
 * Evidence at one immutable head; the diff is from its merge base with base.
 * @internal
 */
export interface Material {
  /** Resolved commits defining the comparison, never movable branch names. */
  readonly base: string;
  readonly head: string;
  /** Intent supplied by the PR; offline comparisons explicitly lack it. */
  readonly title: string;
  readonly body: string;
  readonly ticket: string | undefined;
  /** Candidates to route, with separate diffs to keep each review in scope. */
  readonly selection: Selection;
  readonly teachingDiff: string;
  readonly designDiff: string;
  /** Changed text and API reports with lines that findings may cite. */
  readonly files: ReadonlyMap<string, string>;
  /** Teaching removals still need review even though they have no head blob. */
  readonly deleted: readonly string[];
}

/** Split NUL-delimited git paths, preserving spaces and line breaks in names. */
const paths = (output: string): string[] =>
  output.split("\0").filter((path) => path !== "");

/**
 * Select paths, without guessing proposal intent from headings or keywords.
 * Renames must be supplied as a deletion and an addition so neither side hides.
 * @internal
 */
export function selectPaths(
  changed: readonly string[],
  atHead: readonly string[],
): Selection {
  const surviving = new Set(atHead);
  return {
    teaching: changed.filter((path) => path.startsWith("deck-kit/")),
    design: changed.filter(
      (path) =>
        path.startsWith("docs/research/") &&
        path.endsWith(".md") &&
        surviving.has(path),
    ),
  };
}

/** The hosting metadata needed to bind material and check list completeness. */
interface PullRequest {
  readonly number: number;
  readonly title: string;
  readonly body: string;
  readonly baseRefOid: string;
  readonly headRefOid: string;
  readonly changedFiles: number;
}

/** Refuse malformed metadata rather than turning missing fields into a skip. */
function pullRequest(text: string): PullRequest {
  const value: unknown = JSON.parse(text);
  if (
    typeof value !== "object" ||
    value === null ||
    !("number" in value) ||
    typeof value.number !== "number" ||
    !("title" in value) ||
    typeof value.title !== "string" ||
    !("body" in value) ||
    typeof value.body !== "string" ||
    !("baseRefOid" in value) ||
    typeof value.baseRefOid !== "string" ||
    !("headRefOid" in value) ||
    typeof value.headRefOid !== "string" ||
    !("changedFiles" in value) ||
    typeof value.changedFiles !== "number"
  ) {
    throw new Error("teaching-design-review: incomplete pull request metadata");
  }
  return {
    number: value.number,
    title: value.title,
    body: value.body,
    baseRefOid: value.baseRefOid,
    headRefOid: value.headRefOid,
    changedFiles: value.changedFiles,
  };
}

/**
 * Gather full local diffs and head blobs. PR counts are checked with rename
 * detection, as GitHub counts a rename once; selection disables renames so a
 * move out of deck-kit remains a teaching change. Missing objects are errors.
 * @internal
 */
export function gatherMaterial(
  tools: Tools,
  request: Request,
): Material | undefined {
  const pr =
    "pr" in request
      ? pullRequest(
          tools.gh(
            "pr",
            "view",
            String(request.pr),
            "--json",
            "number,title,body,headRefOid,baseRefOid,changedFiles",
          ),
        )
      : undefined;
  const baseRef = "base" in request ? request.base : (pr?.baseRefOid ?? "");
  const headRef = "head" in request ? request.head : (pr?.headRefOid ?? "");
  const base = tools
    .git("rev-parse", "--verify", "--end-of-options", `${baseRef}^{commit}`)
    .trim();
  const head = tools
    .git("rev-parse", "--verify", "--end-of-options", `${headRef}^{commit}`)
    .trim();
  const range = `${base}...${head}`;
  if (pr !== undefined) {
    const count = paths(
      tools.git("diff", "--name-only", "--find-renames", "-z", range),
    ).length;
    if (count !== pr.changedFiles) {
      throw new Error(
        `teaching-design-review: incomplete changed-file list for #${String(pr.number)} (${String(count)} of ${String(pr.changedFiles)}); refusing review.`,
      );
    }
  }
  const changed = paths(
    tools.git("diff", "--name-only", "--no-renames", "-z", range),
  );
  const atHead = paths(tools.git("ls-tree", "-r", "--name-only", "-z", head));
  const selection = selectPaths(changed, atHead);
  if (selection.teaching.length === 0 && selection.design.length === 0) {
    return undefined;
  }
  if (!atHead.includes("BRIEF.md")) {
    throw new Error(
      `teaching-design-review: BRIEF.md is missing at ${head}; the model cannot be verified.`,
    );
  }

  /** Read only the review's two scopes, with external diff helpers disabled. */
  const diff = (directory: string): string =>
    tools.git(
      "diff",
      "--no-ext-diff",
      "--no-textconv",
      "--no-renames",
      range,
      "--",
      directory,
    );
  const files = new Map<string, string>();
  const wanted = new Set([
    "BRIEF.md",
    ...selection.teaching.filter((path) =>
      /\.(?:md|[cm]?tsx?|json)$/.test(path),
    ),
    ...selection.design,
    ...atHead.filter((path) =>
      /^packages\/[^/]+\/etc\/[^/]+\.api\.md$/.test(path),
    ),
  ]);
  for (const path of wanted) {
    if (atHead.includes(path)) {
      files.set(path, tools.git("show", `${head}:${path}`));
    }
  }
  const ticketNumber = pr === undefined ? undefined : closedIssue(pr.body);
  const ticket =
    ticketNumber === undefined
      ? undefined
      : tools.gh(
          "issue",
          "view",
          String(ticketNumber),
          "--json",
          "number,title,body",
        );
  return {
    base,
    head,
    title: pr?.title ?? `Revision ${head}`,
    body:
      pr?.body ?? "Offline comparison; no pull request description supplied.",
    ticket,
    selection,
    teachingDiff: selection.teaching.length === 0 ? "" : diff("deck-kit/"),
    designDiff: selection.design.length === 0 ? "" : diff("docs/research/"),
    files,
    deleted: selection.teaching.filter((path) => !atHead.includes(path)),
  };
}

/** A fence longer than any backtick run in evidence keeps nested examples intact. */
function fenced(text: string, language: string): string {
  const width = Math.max(
    3,
    ...[...text.matchAll(/`+/g)].map((match) => match[0].length + 1),
  );
  const fence = "`".repeat(width);
  return `${fence}${language}\n${text.trimEnd()}\n${fence}`;
}

/**
 * Render a complete packet, or the skill's exact nothing-to-review signal.
 * @internal
 */
export function renderMaterial(
  material: Material | undefined,
  label: string,
): string {
  if (material === undefined) {
    return `teaching-design-review: ${label} changes no deck-kit files or surviving research documents; nothing to review.`;
  }
  /** Head line numbers let findings point back to the committed document. */
  const numbered = (text: string): string =>
    text
      .trimEnd()
      .split("\n")
      .map((line, index) => `${String(index + 1)}: ${line}`)
      .join("\n");
  return [
    `# Teaching and design review of ${label}: ${material.title}`,
    `Base: ${material.base}\nHead: ${material.head}\n\nAll file lines below are at Head. For more context use git show Head:path; do not read a different checkout as evidence.`,
    "## Pull request",
    material.body,
    "## Ticket",
    material.ticket ??
      "No ticket supplied; ask for intent rather than inventing it.",
    "## Selection",
    `Teaching: ${material.selection.teaching.length === 0 ? "none" : "required"}`,
    "Teaching paths:",
    ...material.selection.teaching.map((path) => `- ${path}`),
    "Research candidates (read each for proposed API or concepts; a path alone is not a design verdict):",
    ...material.selection.design.map((path) => `- ${path}`),
    "## Deck-kit diff",
    fenced(material.teachingDiff || "No deck-kit change.", "diff"),
    "## Research diff",
    fenced(material.designDiff || "No research candidate.", "diff"),
    "## Deleted teaching files",
    ...(material.deleted.length === 0
      ? ["None."]
      : material.deleted.map((path) => `- ${path} (deleted)`)),
    "## Files at head",
    ...[...material.files].map(
      ([path, text]) => `### ${path}\n\n${fenced(numbered(text), "text")}`,
    ),
  ].join("\n\n");
}
