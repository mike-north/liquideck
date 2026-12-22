/**
 * Gathers the API review material for one pull request from a `gh` and a
 * `git` the caller supplies.
 *
 * The pull request's changed files and report diff come from `git diff` over
 * the pull request's base and head commits, never from `gh`. The `files`
 * field of `gh pr view` stops at 100 files and `gh pr diff` fails above 300,
 * and a truncated list would read as "nothing to review". The file count `gh`
 * reports is checked against the local list, so an incomplete list is an
 * error rather than a silent miss.
 */
import {
  changedReports,
  closedIssue,
  findSymbolSources,
  packageOfReport,
  parseReportDiff,
  type ReviewMaterial,
  type SymbolSource,
} from "./api-review.ts";

/** The command runners this module drives; each returns stdout and throws on failure. */
export interface Tools {
  /** Run `gh` for the repository under review, with `--repo` already applied. */
  readonly gh: (...args: string[]) => string;
  /** Run `git` in the local clone. */
  readonly git: (...args: string[]) => string;
}

/** The subset of `gh pr view --json` this module reads. */
interface PullRequest {
  readonly number: number;
  readonly title: string;
  readonly body: string;
  readonly headRefOid: string;
  readonly baseRefOid: string;
  /** The total number of files the pull request changes, however many `files` lists. */
  readonly changedFiles: number;
}

/** The subset of `gh issue view --json` this module reads. */
interface Issue {
  readonly number: number;
  readonly title: string;
  readonly body: string;
}

/** Split command output into its non-empty lines. */
const lines = (output: string): string[] => output.split("\n").filter((line) => line !== "");

/**
 * Collect the review material for a pull request.
 *
 * @param tools - The `gh` and `git` runners.
 * @param prNumber - The pull request number.
 * @returns The material, or `undefined` when the pull request changes no API
 *   report. `undefined` is only returned once the full changed-file list has
 *   been read and matches the count `gh` reports.
 * @throws Error when the changed-file list cannot be read completely, or when
 *   `gh` or `git` fails.
 */
export function gatherMaterial(tools: Tools, prNumber: number): ReviewMaterial | undefined {
  const { gh, git } = tools;
  const pr = JSON.parse(
    gh("pr", "view", String(prNumber), "--json", "number,title,body,headRefOid,baseRefOid,changedFiles"),
  ) as PullRequest;

  for (const commit of [pr.baseRefOid, pr.headRefOid]) {
    try {
      git("cat-file", "-e", `${commit}^{commit}`);
    } catch {
      git("fetch", "--quiet", "origin", commit);
    }
  }

  const range = `${pr.baseRefOid}...${pr.headRefOid}`;
  // GitHub counts a rename as one changed file, so the completeness check
  // forces git's rename detection on, whatever `diff.renames` says; reports are found with it off so that a
  // report renamed away still appears under its old path.
  const countedFiles = lines(git("diff", "--name-only", "--find-renames", range)).length;
  const changedPaths = lines(git("diff", "--name-only", "--no-renames", range));
  if (countedFiles !== pr.changedFiles) {
    throw new Error(
      `api-review: listed ${String(countedFiles)} changed files for #${String(prNumber)} but the pull request changes ${String(pr.changedFiles)}; refusing to report on an incomplete list.`,
    );
  }
  const reports = changedReports(changedPaths);
  if (reports.length === 0) {
    return undefined;
  }

  /** Read one file at the head commit, or `undefined` when it is not there. */
  const atHead = (path: string): string | undefined => {
    try {
      return git("show", `${pr.headRefOid}:${path}`);
    } catch {
      return undefined;
    }
  };
  /** Every path under a directory at the head commit. */
  const listAtHead = (directory: string): string[] =>
    lines(git("ls-tree", "-r", "--name-only", pr.headRefOid, "--", directory));

  const reportDiff = git("diff", "--no-renames", range, "--", ...reports);
  const changes = parseReportDiff(reportDiff);

  const sources = new Map<string, SymbolSource | undefined>();
  for (const change of changes) {
    const files = new Map<string, string>();
    for (const path of listAtHead(`packages/${change.packageName}/src`).filter((path) => path.endsWith(".ts"))) {
      const contents = atHead(path);
      if (contents !== undefined) {
        files.set(path, contents);
      }
    }
    for (const [name, source] of findSymbolSources(
      files,
      change.symbols.map((symbol) => symbol.name),
      `packages/${change.packageName}/src/index.ts`,
    )) {
      sources.set(name, source);
    }
  }

  const reportsAtHead = new Map<string, string>();
  for (const path of listAtHead("packages").filter((path) => changedReports([path]).length === 1)) {
    const contents = atHead(path);
    if (contents !== undefined) {
      reportsAtHead.set(path, contents);
    }
  }
  for (const report of reports) {
    // A report deleted on the branch is still a change to review; name it.
    if (!reportsAtHead.has(report)) {
      reportsAtHead.set(report, `(deleted on this branch; package ${packageOfReport(report)})`);
    }
  }

  const ticketNumber = closedIssue(pr.body);
  const ticket =
    ticketNumber === undefined
      ? undefined
      : (JSON.parse(gh("issue", "view", String(ticketNumber), "--json", "number,title,body")) as Issue);

  return {
    pr: pr.number,
    title: pr.title,
    body: pr.body,
    headSha: pr.headRefOid,
    ...(ticket === undefined ? {} : { ticket }),
    reportDiff,
    changes,
    sources,
    reportsAtHead,
  };
}
