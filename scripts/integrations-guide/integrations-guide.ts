/**
 * The integrations guide check: every route the guide names is installable.
 *
 * The guide under `deck-kit/integrations/` tells a designing agent which
 * route to take to a Mac app. It must not drift into naming a package that
 * does not exist, so each entry carries a route table and this module
 * proves two things about the directory as a whole:
 *
 * 1. Every table row names something installable: an npm package the
 *    registry serves at the stated version or newer (prereleases excluded),
 *    or a command present on the `PATH` on macOS.
 * 2. The tables are the one source. A route named in prose anywhere in the
 *    directory (a scoped package name, an npm package-page link, the package
 *    of an install command, or `osascript`) appears in a table. The framework's
 *    own `@liquideck/*` packages are not routes to an app, so the prose may
 *    name them freely.
 *
 * The check needs no secret and no running server. The registry lookup is
 * injected so tests run offline, and an unreachable registry is reported as
 * a skip, never as a pass.
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { proseUrls } from "./prose-urls.ts";

/** The header a route table must carry, cell by cell. */
export const ROUTE_TABLE_HEADER = ["Route", "Kind", "Name", "At least", "Role"] as const;

/** What a route row installs: a package from the npm registry, or an executable. */
export type RouteKind = "npm" | "command";

/** One row of a route table: one installable thing a route depends on. */
export interface RouteRow {
  /** The route the row belongs to, as the entry names it (`macts`, `ofocus`, ...). */
  readonly route: string;
  readonly kind: RouteKind;
  /** The npm package name or the executable name, without backticks. */
  readonly name: string;
  /** For `npm`, the lowest version the entry was written against; `undefined` for a command. */
  readonly atLeast: string | undefined;
  /** The role column, kept for reporting. */
  readonly role: string;
  /** The guide file the row came from, relative to the guide directory. */
  readonly file: string;
}

/** A route named in the prose of the guide, with where it was named. */
export interface RouteMention {
  readonly kind: RouteKind;
  readonly name: string;
  readonly file: string;
}

/** The guide as read from disk: every file's text, keyed by relative path. */
export type GuideFiles = ReadonlyMap<string, string>;

/**
 * A row that cannot be checked because it is malformed. Reported as a
 * failure: a table the check cannot read is not a source of truth.
 */
export interface MalformedRow {
  readonly file: string;
  readonly line: string;
  readonly problem: string;
}

/** The outcome of checking one route row. */
export type RouteVerdict =
  | { readonly status: "ok"; readonly row: RouteRow; readonly detail: string }
  | { readonly status: "failed"; readonly row: RouteRow; readonly detail: string }
  | { readonly status: "skipped"; readonly row: RouteRow; readonly detail: string };

/** What the npm registry said about a package. */
export type RegistryAnswer =
  | { readonly status: "found"; readonly versions: readonly string[]; readonly latest: string | undefined }
  | { readonly status: "missing" }
  | { readonly status: "unreachable"; readonly reason: string };

/** Looks a package up on the npm registry. Injected so tests run offline. */
export type RegistryLookup = (packageName: string) => Promise<RegistryAnswer>;

/** Says whether an executable is on the `PATH`. Injected so tests run anywhere. */
export type CommandLookup = (command: string) => Promise<boolean>;

/** The environment a check runs in: the platform and how it looks things up. */
export interface CheckEnvironment {
  readonly platform: NodeJS.Platform;
  readonly registry: RegistryLookup;
  readonly command: CommandLookup;
}

const NPM_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const COMMAND_NAME = /^[a-z0-9][a-z0-9._-]*$/;
const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;
const SCOPED_PACKAGE = /@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*/g;
const INSTALL_COMMAND = /^\s*(?:\$\s*)?(?:npm\s+(?:install|i|add)|pnpm\s+(?:add|dlx)|yarn\s+add|npx)\s+(.*)$/;
const OSASCRIPT = /\bosascript\b/;

/** Raw package identity follows the exact route prefix; its decoded whole name is validated separately. */
const PACKAGE_PAGE_PATH = /^\/package\/(.+?)\/?$/;

/**
 * The scope of the framework's own packages (`@liquideck/secrets`, ...).
 * They are what a deck is built with, not a route to a Mac app, so the guide
 * names them in prose without a route row. Matched as a whole scope: a
 * lookalike such as `@liquideck-labs/x` is still an app route.
 */
const FRAMEWORK_SCOPE = "@liquideck/";

/**
 * Read every markdown file in the guide directory.
 *
 * @param guideDir - Path to `deck-kit/integrations`.
 * @returns File contents keyed by file name, in name order.
 */
export async function readGuide(guideDir: string): Promise<Map<string, string>> {
  const entries = (await readdir(guideDir)).filter((entry) => entry.endsWith(".md")).sort((a, b) => a.localeCompare(b));
  const files = new Map<string, string>();
  for (const entry of entries) {
    files.set(entry, await readFile(join(guideDir, entry), "utf8"));
  }
  return files;
}

/** Split one markdown table line into trimmed cells, dropping the outer pipes. */
function cells(line: string): string[] {
  const trimmed = line.trim();
  const inner = trimmed.startsWith("|") ? trimmed.slice(1) : trimmed;
  const withoutEnd = inner.endsWith("|") ? inner.slice(0, -1) : inner;
  return withoutEnd.split("|").map((cell) => cell.trim());
}

function isRouteTableHeader(line: string): boolean {
  const found = cells(line);
  return found.length === ROUTE_TABLE_HEADER.length && found.every((cell, i) => cell === ROUTE_TABLE_HEADER[i]);
}

function isSeparatorRow(line: string): boolean {
  return cells(line).every((cell) => /^:?-{3,}:?$/.test(cell));
}

function unquote(cell: string): string | undefined {
  const match = /^`([^`]+)`$/.exec(cell);
  return match?.[1];
}

/**
 * Parse every route table in the guide.
 *
 * A route table starts at a line whose cells are exactly the header above
 * and runs until the first line that is not a table row. Rows that cannot
 * be read are returned as malformed rather than dropped.
 */
export function parseRouteTables(files: GuideFiles): { rows: RouteRow[]; malformed: MalformedRow[] } {
  const rows: RouteRow[] = [];
  const malformed: MalformedRow[] = [];
  for (const [file, text] of files) {
    const lines = text.split("\n");
    let inTable = false;
    for (const line of lines) {
      if (!inTable) {
        if (isRouteTableHeader(line)) {
          inTable = true;
        }
        continue;
      }
      if (!line.trim().startsWith("|")) {
        inTable = false;
        continue;
      }
      if (isSeparatorRow(line)) {
        continue;
      }
      const parsed = parseRow(file, line);
      if ("problem" in parsed) {
        malformed.push(parsed);
      } else {
        rows.push(parsed);
      }
    }
  }
  return { rows, malformed };
}

function parseRow(file: string, line: string): RouteRow | MalformedRow {
  const found = cells(line);
  if (found.length !== ROUTE_TABLE_HEADER.length) {
    return { file, line, problem: `expected ${String(ROUTE_TABLE_HEADER.length)} cells, found ${String(found.length)}` };
  }
  const [route, kindCell, nameCell, atLeastCell, role] = found as [string, string, string, string, string];
  if (kindCell !== "npm" && kindCell !== "command") {
    return { file, line, problem: `Kind must be "npm" or "command", found "${kindCell}"` };
  }
  const name = unquote(nameCell);
  if (name === undefined) {
    return { file, line, problem: "Name must be in backticks" };
  }
  if (kindCell === "npm") {
    if (!NPM_NAME.test(name)) {
      return { file, line, problem: `"${name}" is not an npm package name` };
    }
    if (!VERSION.test(atLeastCell)) {
      return { file, line, problem: `At least must be a version like 0.2.0, found "${atLeastCell}"` };
    }
    return { route, kind: "npm", name, atLeast: atLeastCell, role, file };
  }
  if (!COMMAND_NAME.test(name)) {
    return { file, line, problem: `"${name}" is not a command name` };
  }
  if (atLeastCell !== "-") {
    return { file, line, problem: `At least must be "-" for a command, found "${atLeastCell}"` };
  }
  return { route, kind: "command", name, atLeast: undefined, role, file };
}

/**
 * Find every route the prose names: scoped package names anywhere, the
 * npm package-page links, packages of install commands (inline or in a
 * fenced block), and `osascript`. A subpath or version suffix on a scoped
 * name or install argument is stripped to the package.
 * The framework's own packages (`@liquideck/*`) are never mentions.
 * Bare unscoped words remain ambiguous and are not inferred as packages.
 */
export function findMentions(files: GuideFiles): RouteMention[] {
  const mentions: RouteMention[] = [];
  const seen = new Set<string>();
  const add = (mention: RouteMention): void => {
    if (mention.kind === "npm" && mention.name.startsWith(FRAMEWORK_SCOPE)) {
      return;
    }
    const key = `${mention.file}\u0000${mention.kind}\u0000${mention.name}`;
    if (!seen.has(key)) {
      seen.add(key);
      mentions.push(mention);
    }
  };
  for (const [file, text] of files) {
    for (const match of text.matchAll(SCOPED_PACKAGE)) {
      add({ kind: "npm", name: match[0], file });
    }
    for (const candidate of proseUrls(text)) {
      const name = packagePageName(candidate);
      if (name !== undefined) {
        add({ kind: "npm", name, file });
      }
    }
    for (const candidate of commandLines(text)) {
      const install = INSTALL_COMMAND.exec(candidate);
      if (install?.[1] !== undefined) {
        for (const name of installedPackages(install[1])) {
          add({ kind: "npm", name, file });
        }
      }
    }
    if (OSASCRIPT.test(text)) {
      add({ kind: "command", name: "osascript", file });
    }
  }
  return mentions;
}

/**
 * An explicit npm package page supplies the identity an unscoped word lacks.
 * Only the npm website's exact hosts and package-page path count here;
 * search pages, other sites and nested URLs do not name a package this way.
 * Package identity is decoded exactly once, then validated as a whole name;
 * malformed escapes or decoded delimiters never repair a prefix into a package.
 * Reading the URL is local: only listed table rows reach the injected registry.
 */
function packagePageName(candidate: string): string | undefined {
  let page: URL;
  try {
    page = new URL(candidate);
  } catch {
    return undefined;
  }
  if (page.host !== "npmjs.com" && page.host !== "www.npmjs.com") {
    return undefined;
  }
  const encodedName = PACKAGE_PAGE_PATH.exec(page.pathname)?.[1];
  if (encodedName === undefined) {
    return undefined;
  }
  let name: string;
  try {
    name = decodeURIComponent(encodedName);
  } catch {
    return undefined;
  }
  return NPM_NAME.test(name) ? name : undefined;
}

/** Every inline code span and every line of a fenced code block, as candidate commands. */
function commandLines(text: string): string[] {
  const lines: string[] = [];
  let fenced = false;
  for (const line of text.split("\n")) {
    if (line.trim().startsWith("```")) {
      fenced = !fenced;
      continue;
    }
    if (fenced) {
      lines.push(line);
    }
  }
  for (const span of text.matchAll(/`([^`\n]+)`/g)) {
    if (span[1] !== undefined) {
      lines.push(span[1]);
    }
  }
  return lines;
}

/** The package names in an install command's arguments, without flags, versions or comments. */
function installedPackages(args: string): string[] {
  const names: string[] = [];
  for (const token of args.split("#")[0]?.split(/\s+/) ?? []) {
    if (token === "" || token.startsWith("-")) {
      continue;
    }
    const name = token.startsWith("@") ? token.replace(/(^@[^/]+\/[^@]+)@.*$/, "$1") : token.replace(/@.*$/, "");
    if (NPM_NAME.test(name)) {
      names.push(name);
    }
  }
  return names;
}

/**
 * The mentions with no row: routes the prose names that no table lists.
 */
export function findUnlistedMentions(rows: readonly RouteRow[], mentions: readonly RouteMention[]): RouteMention[] {
  const listed = new Set(rows.map((row) => `${row.kind}\u0000${row.name}`));
  return mentions.filter((mention) => !listed.has(`${mention.kind}\u0000${mention.name}`));
}

/** Parse `major.minor.patch[-prerelease]`; `undefined` for anything else. */
export function parseVersion(text: string): { major: number; minor: number; patch: number; prerelease: string | undefined } | undefined {
  const match = VERSION.exec(text);
  if (!match) {
    return undefined;
  }
  const [, major, minor, patch, prerelease] = match;
  return { major: Number(major), minor: Number(minor), patch: Number(patch), prerelease };
}

/**
 * Whether a published version satisfies "at least" a stated one. A
 * prerelease never satisfies: `0.0.0-stage` is not an installable 0.2.0.
 */
export function satisfiesAtLeast(published: string, atLeast: string): boolean {
  const have = parseVersion(published);
  const want = parseVersion(atLeast);
  if (!have || !want || have.prerelease !== undefined) {
    return false;
  }
  if (have.major !== want.major) {
    return have.major > want.major;
  }
  if (have.minor !== want.minor) {
    return have.minor > want.minor;
  }
  return have.patch >= want.patch;
}

/**
 * Check one row against the environment.
 */
export async function verifyRoute(row: RouteRow, env: CheckEnvironment): Promise<RouteVerdict> {
  if (row.kind === "command") {
    if (env.platform !== "darwin") {
      return { status: "skipped", row, detail: `commands are only checked on macOS (this is ${env.platform})` };
    }
    return (await env.command(row.name))
      ? { status: "ok", row, detail: "on the PATH" }
      : { status: "failed", row, detail: "not found on the PATH" };
  }
  const atLeast = row.atLeast ?? "0.0.0";
  const answer = await env.registry(row.name);
  switch (answer.status) {
    case "unreachable":
      return { status: "skipped", row, detail: `registry unreachable: ${answer.reason}` };
    case "missing":
      return { status: "failed", row, detail: "not on the npm registry" };
    case "found": {
      const satisfying = answer.versions.filter((version) => satisfiesAtLeast(version, atLeast));
      if (satisfying.length === 0) {
        const latest = answer.latest ?? "none";
        return { status: "failed", row, detail: `no version at or above ${atLeast} (latest ${latest})` };
      }
      return { status: "ok", row, detail: `at least ${atLeast} (latest ${answer.latest ?? "unknown"})` };
    }
  }
}

/** The whole check's result, for the entry point to print and judge. */
export interface GuideReport {
  readonly rows: readonly RouteRow[];
  readonly malformed: readonly MalformedRow[];
  readonly unlisted: readonly RouteMention[];
  readonly verdicts: readonly RouteVerdict[];
}

/**
 * Run the whole check over a guide read from disk.
 */
export async function checkGuide(files: GuideFiles, env: CheckEnvironment): Promise<GuideReport> {
  const { rows, malformed } = parseRouteTables(files);
  const unlisted = findUnlistedMentions(rows, findMentions(files));
  const verdicts = await Promise.all(rows.map((row) => verifyRoute(row, env)));
  return { rows, malformed, unlisted, verdicts };
}

/** Whether a report means the check passed. Skips pass; they are printed so nobody mistakes them for a check. */
export function reportOk(report: GuideReport): boolean {
  return (
    report.rows.length > 0 &&
    report.malformed.length === 0 &&
    report.unlisted.length === 0 &&
    report.verdicts.every((verdict) => verdict.status !== "failed")
  );
}

/**
 * Render a report as the lines the entry point prints, one per finding.
 */
export function formatReport(report: GuideReport): string[] {
  const lines: string[] = [];
  if (report.rows.length === 0) {
    lines.push("integrations-guide: no route table found; every entry needs one.");
  }
  for (const row of report.malformed) {
    lines.push(`integrations-guide: ${row.file}: malformed route row (${row.problem}): ${row.line.trim()}`);
  }
  for (const mention of report.unlisted) {
    lines.push(`integrations-guide: ${mention.file}: names ${mention.kind} route "${mention.name}" in prose but no route table lists it.`);
  }
  for (const verdict of report.verdicts) {
    const label = verdict.status === "ok" ? "ok" : verdict.status === "failed" ? "FAILED" : "skipped";
    const version = verdict.row.atLeast === undefined ? "" : ` ${verdict.row.atLeast}`;
    lines.push(`integrations-guide: ${label}: ${verdict.row.kind} ${verdict.row.name}${version}: ${verdict.detail}`);
  }
  return lines;
}

/**
 * The real registry lookup: one GET per package against registry.npmjs.org,
 * with a timeout. A network failure or a server error is "unreachable",
 * never a pass.
 */
export function npmRegistryLookup(fetchImpl: typeof fetch = fetch, timeoutMs = 10_000): RegistryLookup {
  return async (packageName) => {
    const url = `https://registry.npmjs.org/${packageName.replace("/", "%2F")}`;
    let response: Response;
    try {
      response = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      return { status: "unreachable", reason: error instanceof Error ? error.message : String(error) };
    }
    if (response.status === 404) {
      return { status: "missing" };
    }
    if (!response.ok) {
      return { status: "unreachable", reason: `HTTP ${String(response.status)}` };
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch (error) {
      return { status: "unreachable", reason: `unreadable response: ${error instanceof Error ? error.message : String(error)}` };
    }
    return readRegistryDocument(body);
  };
}

/**
 * Read the versions and the `latest` tag out of a registry packument.
 * Anything not shaped like one is "unreachable": the check cannot tell.
 */
export function readRegistryDocument(body: unknown): RegistryAnswer {
  if (typeof body !== "object" || body === null) {
    return { status: "unreachable", reason: "response is not a registry document" };
  }
  const document = body as { versions?: unknown; "dist-tags"?: unknown };
  if (typeof document.versions !== "object" || document.versions === null) {
    return { status: "unreachable", reason: "response has no versions" };
  }
  const tags = document["dist-tags"];
  const latest =
    typeof tags === "object" && tags !== null && typeof (tags as { latest?: unknown }).latest === "string"
      ? (tags as { latest: string }).latest
      : undefined;
  return { status: "found", versions: Object.keys(document.versions), latest };
}
