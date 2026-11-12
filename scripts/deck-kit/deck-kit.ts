/**
 * The deck-kit structural check: the plugin under `deck-kit/` is a Claude
 * Code plugin that installs, and its roles say what the design says.
 *
 * Deck-kit ships prose, not code, so nothing compiles it and nothing runs
 * it before an agent reads it. This module proves, offline, the things a
 * fresh agent will rely on:
 *
 * 1. The manifest (`deck-kit/.claude-plugin/plugin.json`) and the local
 *    marketplace entry (`.claude-plugin/marketplace.json` at the workspace
 *    root) are well formed, agree on the plugin's name, and point at the
 *    plugin's directory.
 * 2. Every agent has the frontmatter a subagent needs (`name` matching its
 *    file, a `description`), and every skill directory has a `SKILL.md` with
 *    `name` matching the directory and a `description`.
 * 3. Each role names its places under two fixed headings, and the
 *    assignment is the model's: the designer owns the keys, the deck's UI
 *    state, the roles, the style and the deck; the curator owns the
 *    sources and their actions. Each role's `tools` allowlist holds what the
 *    arc asks of it (the curator installs packages and checks, the designer
 *    checks and pushes an installed deck). The reader, the prediction subject, has the read tools
 *    and nothing else.
 * 4. Every relative link and every `${CLAUDE_PLUGIN_ROOT}` path in the
 *    plugin's markdown resolves, so the integrations guide and the skills
 *    are reachable from where they are named.
 * 5. The example project keeps to its places: every module sits in a
 *    place and no import crosses a rule between places, by the check a
 *    user project runs (`checkPlaces` from `@liquideck/testing`).
 * 6. Every code block in the markdown, other than a shell command, quotes
 *    an example file verbatim: it follows a line that names the file and
 *    links to it under `examples/`, and its lines appear in
 *    that file as written. The examples are type-checked
 *    (`scripts/deck-kit/check.ts`), so a skill can never show code that
 *    does not compile or that the examples do not hold.
 *
 * The official validator, `claude plugin validate --strict`, is run when
 * the `claude` command is present and reported as a skip when it is not,
 * never as a pass: CI has no `claude`, and the checks above are what hold
 * there.
 */
import { execFile } from "node:child_process";
import { access, constants, readdir, readFile, stat } from "node:fs/promises";
import { delimiter, dirname, join, normalize, relative, sep } from "node:path";
import { promisify } from "node:util";

import { PLACES, checkPlaces, formatPlaceViolation, type PlacePath } from "@liquideck/testing";

/** The plugin's directory, relative to the workspace root. */
export const PLUGIN_DIR = "deck-kit";

/** The plugin's name, as the manifest and the marketplace entry must both state it. */
export const PLUGIN_NAME = "deck-kit";

/** The places of a user project, as the model lays them out (`deck-kit/skills/the-model/SKILL.md`, "Where each thing lives") and the framework's places check holds a project to them. */
export const LAYER_PLACES: readonly PlacePath[] = PLACES;

/** One of the places of a user project. */
export type LayerPlace = PlacePath;

/** A role that writes code: which layers it owns and which it never touches. Together the two lists cover every place. */
export interface Role {
  /** The agent's name, which is also its file name under `agents/`. */
  readonly name: string;
  readonly owns: readonly LayerPlace[];
  readonly never: readonly LayerPlace[];
  /**
   * The tools the role's `tools` allowlist may name: the arc asks nothing
   * more of the role. A tool outside the list is a grant the arc does not
   * make, and a name in `required` that is missing is checking the role
   * would be asked for and could not do.
   */
  readonly tools: { readonly allowed: readonly string[]; readonly required: readonly string[] };
}

/** The tools every role that writes code has: reading, writing and editing files, and the two searches. */
const FILE_TOOLS: readonly string[] = ["Read", "Write", "Edit", "Grep", "Glob"];

/** The research tools of the arc's first step: a role fetches a listing, a repository or a vendor's documentation. */
const RESEARCH_TOOLS: readonly string[] = ["WebFetch", "WebSearch"];

/** The command that proves a role's types and places, run by the role that wrote them. */
const CHECK = "Bash(pnpm run check)";

/** The tests, which the project's `check` does not run. */
const TEST = "Bash(pnpm test)";

/** Delivery after green checks, once the user has installed this project's deck; never an install or app start. */
const PUSH = "Bash(pnpm run push:deck)";

/** The designer's removal of the starter counter: its key file and its test, the two files the arc names. */
const STARTER_REMOVALS: readonly string[] = ["Bash(rm src/keys/counter.tsx)", "Bash(rm test/counter.test.tsx)"];

/**
 * The ownership the model fixes: the designer owns the keys, the deck's UI
 * state, the roles, the style and the deck; the curator owns the sources and
 * the actions beside them. A role definition that says otherwise fails the
 * check, so the assignment cannot drift by an edit to prose.
 */
export const ROLES: readonly Role[] = [
  {
    name: "designer",
    owns: ["src/state/", "src/keys/", "src/roles.ts", "src/style.ts", "src/deck.ts"],
    never: ["src/sources/"],
    // The designer checks, removes the starter counter and delivers the finished change; the user alone installs the deck.
    tools: {
      allowed: [...FILE_TOOLS, ...RESEARCH_TOOLS, CHECK, TEST, PUSH, ...STARTER_REMOVALS],
      required: [...FILE_TOOLS, ...RESEARCH_TOOLS, CHECK, TEST, PUSH, ...STARTER_REMOVALS],
    },
  },
  {
    name: "curator",
    owns: ["src/sources/"],
    never: ["src/state/", "src/keys/", "src/roles.ts", "src/style.ts", "src/deck.ts"],
    // The curator installs what its source imports, finds the license first, and runs the check on its own work.
    tools: {
      allowed: [...FILE_TOOLS, ...RESEARCH_TOOLS, "Bash(pnpm add:*)", "Bash(npm view:*)", CHECK, TEST],
      required: [...FILE_TOOLS, ...RESEARCH_TOOLS, "Bash(pnpm add:*)", "Bash(npm view:*)", CHECK, TEST],
    },
  },
];

/** The plugin's example project, relative to the plugin root: the files the skills quote. */
export const EXAMPLES_DIR = "examples";

/** The heading under which a role lists the layers it owns. */
export const OWNS_HEADING = "## Layers you own";

/** The heading under which a role lists the layers it never touches. */
export const NEVER_HEADING = "## Layers you never touch";

/** The prediction subject's agent name. */
export const READER = "reader";

/** The only tools the reader may have: it reads code and runs nothing. */
export const READ_TOOLS: readonly string[] = ["Read", "Grep", "Glob"];

/** The guide's entry page, relative to the plugin root; the plugin's README, the curator and the research skill must link to it. */
export const GUIDE_README = "integrations/README.md";

/** The markdown files that must name the guide, relative to the plugin root. */
export const GUIDE_READERS: readonly string[] = ["README.md", "agents/curator.md", "skills/research-before-proposing/SKILL.md"];

/** One problem found, with the file it is in (relative to the workspace root) and what is wrong. */
export interface Finding {
  readonly file: string;
  readonly problem: string;
}

/** A markdown file's frontmatter as flat fields, and the body after it. */
export interface Frontmatter {
  readonly fields: ReadonlyMap<string, string>;
  readonly body: string;
}

/**
 * Parse the YAML frontmatter the subagent and skill formats use: `key: value`
 * lines between two `---` lines. A YAML list under a key (`- item` lines) is
 * joined into the key's value with commas, which is the other spelling the
 * format accepts for `tools`.
 *
 * @returns `undefined` when the file does not start with frontmatter or the block is not closed.
 */
export function parseFrontmatter(text: string): Frontmatter | undefined {
  const lines = text.split("\n");
  if (lines[0]?.trim() !== "---") {
    return undefined;
  }
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
  if (end === -1) {
    return undefined;
  }
  const fields = new Map<string, string>();
  let lastKey: string | undefined;
  for (const line of lines.slice(1, end)) {
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (item !== null && lastKey !== undefined) {
      const previous = fields.get(lastKey) ?? "";
      fields.set(lastKey, previous === "" ? (item[1] ?? "") : `${previous}, ${item[1] ?? ""}`);
      continue;
    }
    const field = /^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/.exec(line);
    if (field !== null) {
      lastKey = field[1] ?? "";
      fields.set(lastKey, (field[2] ?? "").trim());
    }
  }
  return { fields, body: lines.slice(end + 1).join("\n") };
}

/** Whether a parsed JSON value is a plain object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A non-empty string field of a record, or `undefined`. */
function stringField(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

/**
 * Check the plugin manifest: valid JSON, named `deck-kit`, with the version,
 * description and author the format recommends. A missing version would let
 * every edit ship under the same one; a missing description leaves the
 * marketplace listing blank.
 *
 * @param text - The manifest's text, or `undefined` when the file is missing.
 * @param file - The manifest's path for findings.
 */
export function checkManifest(text: string | undefined, file = `${PLUGIN_DIR}/.claude-plugin/plugin.json`): Finding[] {
  if (text === undefined) {
    return [{ file, problem: "the plugin manifest is missing" }];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error: unknown) {
    return [{ file, problem: `not valid JSON: ${error instanceof Error ? error.message : String(error)}` }];
  }
  if (!isRecord(parsed)) {
    return [{ file, problem: "the manifest must be a JSON object" }];
  }
  const findings: Finding[] = [];
  if (stringField(parsed, "name") !== PLUGIN_NAME) {
    findings.push({ file, problem: `"name" must be "${PLUGIN_NAME}"` });
  }
  for (const key of ["version", "description"]) {
    if (stringField(parsed, key) === undefined) {
      findings.push({ file, problem: `"${key}" is missing` });
    }
  }
  const author = parsed["author"];
  if (!isRecord(author) || stringField(author, "name") === undefined) {
    findings.push({ file, problem: `"author.name" is missing` });
  }
  return findings;
}

/**
 * Check the local marketplace entry: valid JSON with a name and an owner,
 * and exactly one plugin entry that is named as the manifest is and whose
 * source is the plugin's directory. The entry name is the install id and the
 * manifest name is the skills' prefix; when they differ an install by the
 * manifest name fails.
 *
 * @param text - The marketplace file's text, or `undefined` when missing.
 * @param file - The marketplace file's path for findings.
 */
export function checkMarketplace(text: string | undefined, file = ".claude-plugin/marketplace.json"): Finding[] {
  if (text === undefined) {
    return [{ file, problem: "the marketplace file is missing" }];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error: unknown) {
    return [{ file, problem: `not valid JSON: ${error instanceof Error ? error.message : String(error)}` }];
  }
  if (!isRecord(parsed)) {
    return [{ file, problem: "the marketplace file must be a JSON object" }];
  }
  const findings: Finding[] = [];
  if (stringField(parsed, "name") === undefined) {
    findings.push({ file, problem: `"name" is missing` });
  }
  const owner = parsed["owner"];
  if (!isRecord(owner) || stringField(owner, "name") === undefined) {
    findings.push({ file, problem: `"owner.name" is missing` });
  }
  const plugins = parsed["plugins"];
  if (!Array.isArray(plugins)) {
    findings.push({ file, problem: `"plugins" must be an array` });
    return findings;
  }
  const entries = plugins.filter(isRecord).filter((entry) => stringField(entry, "name") === PLUGIN_NAME);
  if (entries.length !== 1) {
    findings.push({ file, problem: `exactly one plugin entry must be named "${PLUGIN_NAME}"; found ${String(entries.length)}` });
    return findings;
  }
  const source = stringField(entries[0] ?? {}, "source");
  if (source !== `./${PLUGIN_DIR}`) {
    findings.push({ file, problem: `the "${PLUGIN_NAME}" entry's source must be "./${PLUGIN_DIR}", not ${JSON.stringify(source)}` });
  }
  return findings;
}

/**
 * Check one agent file: frontmatter present, `name` equal to the file's
 * stem (the harness falls back to the file name, so a mismatch would
 * register the agent twice over), no `:` in the name (reserved for the
 * plugin prefix), and a non-empty `description`, which is what the harness
 * reads to decide when to dispatch.
 *
 * @param file - The agent's path relative to the workspace root.
 * @param text - The file's text.
 */
export function checkAgent(file: string, text: string): Finding[] {
  const frontmatter = parseFrontmatter(text);
  if (frontmatter === undefined) {
    return [{ file, problem: "no frontmatter: the file must start with a `---` block" }];
  }
  const findings: Finding[] = [];
  const stem = file.split("/").at(-1)?.replace(/\.md$/, "") ?? "";
  const name = frontmatter.fields.get("name") ?? "";
  if (name === "") {
    findings.push({ file, problem: "frontmatter has no `name`" });
  } else if (name !== stem) {
    findings.push({ file, problem: `frontmatter \`name\` is "${name}" but the file is "${stem}.md"` });
  } else if (name.includes(":")) {
    findings.push({ file, problem: "`name` must not contain `:`; it is reserved for the plugin prefix" });
  }
  if ((frontmatter.fields.get("description") ?? "") === "") {
    findings.push({ file, problem: "frontmatter has no `description`" });
  }
  if (frontmatter.body.trim() === "") {
    findings.push({ file, problem: "the agent has no body" });
  }
  return findings;
}

/**
 * Check one skill: `SKILL.md` present, with frontmatter whose `name` is the
 * directory's name and a non-empty `description`.
 *
 * @param dir - The skill directory relative to the workspace root.
 * @param text - The `SKILL.md` text, or `undefined` when missing.
 */
export function checkSkill(dir: string, text: string | undefined): Finding[] {
  const file = `${dir}/SKILL.md`;
  if (text === undefined) {
    return [{ file, problem: "the skill directory has no SKILL.md" }];
  }
  const frontmatter = parseFrontmatter(text);
  if (frontmatter === undefined) {
    return [{ file, problem: "no frontmatter: the file must start with a `---` block" }];
  }
  const findings: Finding[] = [];
  const dirName = dir.split("/").at(-1) ?? "";
  const name = frontmatter.fields.get("name") ?? "";
  if (name === "") {
    findings.push({ file, problem: "frontmatter has no `name`" });
  } else if (name !== dirName) {
    findings.push({ file, problem: `frontmatter \`name\` is "${name}" but the directory is "${dirName}"` });
  }
  if ((frontmatter.fields.get("description") ?? "") === "") {
    findings.push({ file, problem: "frontmatter has no `description`" });
  }
  if (frontmatter.body.trim() === "") {
    findings.push({ file, problem: "the skill has no body" });
  }
  return findings;
}

/** The text of one `## ` section: from its heading to the next `## ` heading. */
function section(body: string, heading: string): string | undefined {
  const lines = body.split("\n");
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start === -1) {
    return undefined;
  }
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return (end === -1 ? rest : rest.slice(0, end)).join("\n");
}

/**
 * Check that a role names its layers as the design assigns them: every
 * place it owns appears under the owns heading and not under the never
 * heading, and every place it never touches the other way round. The two
 * lists must cover every place, so a fresh agent is never left to guess
 * about one.
 *
 * @param role - The role's expected assignment.
 * @param file - The agent's path for findings.
 * @param body - The agent's body after the frontmatter.
 */
export function checkRole(role: Role, file: string, body: string): Finding[] {
  const findings: Finding[] = [];
  const owns = section(body, OWNS_HEADING);
  const never = section(body, NEVER_HEADING);
  if (owns === undefined) {
    findings.push({ file, problem: `no \`${OWNS_HEADING}\` section` });
  }
  if (never === undefined) {
    findings.push({ file, problem: `no \`${NEVER_HEADING}\` section` });
  }
  if (owns === undefined || never === undefined) {
    return findings;
  }
  for (const place of LAYER_PLACES) {
    const expectOwned = role.owns.includes(place);
    const expectNever = role.never.includes(place);
    if (!expectOwned && !expectNever) {
      findings.push({ file, problem: `the check's ROLES table does not assign ${place} for ${role.name}` });
      continue;
    }
    const inOwns = owns.includes(place);
    const inNever = never.includes(place);
    if (expectOwned && !inOwns) {
      findings.push({ file, problem: `${place} is the ${role.name}'s but is not named under \`${OWNS_HEADING}\`` });
    }
    if (expectOwned && inNever) {
      findings.push({ file, problem: `${place} is the ${role.name}'s but is named under \`${NEVER_HEADING}\`` });
    }
    if (expectNever && !inNever) {
      findings.push({ file, problem: `${place} is not the ${role.name}'s but is not named under \`${NEVER_HEADING}\`` });
    }
    if (expectNever && inOwns) {
      findings.push({ file, problem: `${place} is not the ${role.name}'s but is named under \`${OWNS_HEADING}\`` });
    }
  }
  return findings;
}

/**
 * Check the reader's tools: a `tools` allowlist that is a non-empty subset
 * of the read tools. With an allowlist, every tool not named is denied, so
 * this is what bars the reader from running the project or the test deck,
 * and from any browser tool. An omitted `tools` would
 * inherit everything, and a denylist would miss a tool added later.
 *
 * @param file - The reader's path for findings.
 * @param fields - The reader's frontmatter fields.
 */
export function checkReaderTools(file: string, fields: ReadonlyMap<string, string>): Finding[] {
  const tools = listedTools(fields);
  if (tools.length === 0) {
    return [{ file, problem: "the reader must list `tools`; without the allowlist it inherits every tool" }];
  }
  const findings: Finding[] = [];
  for (const tool of tools) {
    if (!READ_TOOLS.includes(tool)) {
      findings.push({ file, problem: `the reader may not have the tool "${tool}"; only ${READ_TOOLS.join(", ")}` });
    }
  }
  if (!tools.includes("Read")) {
    findings.push({ file, problem: "the reader must have `Read`" });
  }
  return findings;
}

/** The tools in a `tools` field, either spelling, as names with any quotes removed. */
function listedTools(fields: ReadonlyMap<string, string>): string[] {
  return (fields.get("tools") ?? "")
    .split(",")
    .map((tool) => tool.trim().replace(/^["']|["']$/g, ""))
    .filter((tool) => tool !== "");
}

/**
 * Check the tools of a role that writes code: an explicit allowlist (an
 * omitted `tools` inherits every tool, and the run then decides by chance
 * whether the role may install or check), within what the arc asks of the
 * role, and with everything the arc asks it to do for itself. A role asked to
 * run the check that cannot is the failure this holds against.
 *
 * @param role - The role's expected assignment.
 * @param file - The agent's path for findings.
 * @param fields - The agent's frontmatter fields.
 */
export function checkRoleTools(role: Role, file: string, fields: ReadonlyMap<string, string>): Finding[] {
  const tools = listedTools(fields);
  if (tools.length === 0) {
    return [{ file, problem: `the ${role.name} must list \`tools\`; without the allowlist it inherits every tool` }];
  }
  const findings: Finding[] = [];
  for (const tool of tools) {
    if (!role.tools.allowed.includes(tool)) {
      findings.push({ file, problem: `the ${role.name} may not have the tool "${tool}"; the arc asks only ${role.tools.allowed.join(", ")}` });
    }
  }
  for (const tool of role.tools.required) {
    if (!tools.includes(tool)) {
      findings.push({ file, problem: `the ${role.name} must have \`${tool}\`; the arc asks it for work it could not do without it` });
    }
  }
  return findings;
}

/** A relative link or a plugin-root path named in a markdown file. */
export interface Reference {
  /** The file the reference is in, relative to the workspace root. */
  readonly file: string;
  /** The path as written. */
  readonly target: string;
  /** The path it resolves to, relative to the workspace root with `/` separators. */
  readonly resolved: string;
}

/** A path relative to the workspace root with `/` separators and no trailing slash, so a directory reference compares equal to the directory's entry. */
function asPath(path: string): string {
  return normalize(path).split(sep).join("/").replace(/\/+$/, "");
}

/**
 * Every relative markdown link (`[text](path)`) and every
 * `${CLAUDE_PLUGIN_ROOT}/path` in a plugin markdown file, resolved. Links to
 * URLs and anchors alone are not references.
 *
 * @param file - The markdown file's path relative to the workspace root.
 * @param text - Its text.
 */
export function findReferences(file: string, text: string): Reference[] {
  const references: Reference[] = [];
  const dir = dirname(file);
  for (const match of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    const target = (match[1] ?? "").replace(/#.*$/, "");
    if (target === "" || /^[a-z][a-z0-9+.-]*:/i.test(target)) {
      continue;
    }
    references.push({ file, target, resolved: asPath(join(dir, target)) });
  }
  for (const match of text.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([A-Za-z0-9_./-]+)/g)) {
    const target = match[1] ?? "";
    references.push({ file, target: `\${CLAUDE_PLUGIN_ROOT}/${target}`, resolved: asPath(join(PLUGIN_DIR, target)) });
  }
  return references;
}

/**
 * Check that every reference resolves to a file or directory, and that the
 * guide's README is named by each file that must name it.
 *
 * @param markdown - The plugin's markdown files, keyed by path relative to the workspace root.
 * @param exists - Whether a path relative to the workspace root exists.
 */
export function checkReferences(markdown: ReadonlyMap<string, string>, exists: (path: string) => boolean): Finding[] {
  const findings: Finding[] = [];
  for (const [file, text] of markdown) {
    for (const reference of findReferences(file, text)) {
      if (!exists(reference.resolved)) {
        findings.push({ file, problem: `the link "${reference.target}" resolves to ${reference.resolved}, which does not exist` });
      }
    }
  }
  for (const reader of GUIDE_READERS) {
    const file = `${PLUGIN_DIR}/${reader}`;
    const text = markdown.get(file);
    if (text === undefined) {
      findings.push({ file, problem: "missing; it must exist and name the integrations guide" });
      continue;
    }
    const namesGuide = findReferences(file, text).some((reference) => reference.resolved === `${PLUGIN_DIR}/${GUIDE_README}` || reference.resolved === `${PLUGIN_DIR}/${dirname(GUIDE_README)}`);
    if (!namesGuide) {
      findings.push({ file, problem: `does not link to the integrations guide (${GUIDE_README})` });
    }
  }
  return findings;
}

/** The line that names the example a code block quotes: "From", the file's path in backticks as a link's text, the link, and a colon. */
const QUOTE_LINE = /^From \[`([^`]+)`\]\(([^)\s]+)\):$/;

/** The languages of a fenced block that is a command to run rather than code of the deck, and so quotes nothing. */
const COMMAND_FENCES: readonly string[] = ["", "bash"];

/**
 * Check that every code block in the plugin's markdown quotes an example
 * verbatim. A block fenced as a shell command, or with no language, is a
 * command or an output and quotes nothing. Any other block must follow,
 * past blank lines, a `From` line whose label is the file's path inside
 * the example project and whose link reaches that file; and the block's
 * lines, without the blank lines at either end, must appear in the file
 * one after another, exactly as written. A quote of a region of a file is
 * as good as the whole file.
 *
 * @param markdown - The plugin's markdown files, keyed by path relative to the workspace root.
 * @param examples - The example project's files, keyed by path relative to the workspace root.
 */
export function checkQuotes(markdown: ReadonlyMap<string, string>, examples: ReadonlyMap<string, string>): Finding[] {
  const findings: Finding[] = [];
  for (const [file, text] of markdown) {
    const lines = text.split("\n");
    for (let index = 0; index < lines.length; index += 1) {
      const fence = /^```(\S*)$/.exec(lines[index] ?? "");
      if (fence === null) {
        continue;
      }
      const end = lines.findIndex((line, at) => at > index && line === "```");
      if (end === -1) {
        findings.push({ file, problem: `the code block at line ${String(index + 1)} is never closed` });
        break;
      }
      const language = fence[1] ?? "";
      const body = lines.slice(index + 1, end);
      const opening = index;
      index = end;
      if (COMMAND_FENCES.includes(language)) {
        continue;
      }
      let before = opening - 1;
      while (before >= 0 && (lines[before] ?? "").trim() === "") {
        before -= 1;
      }
      const named = QUOTE_LINE.exec(lines[before] ?? "");
      const where = `the \`\`\`${language} block at line ${String(opening + 1)}`;
      if (named === null) {
        findings.push({ file, problem: `${where} is hand-written; quote an example file after a \`From [\`path\`](link):\` line instead` });
        continue;
      }
      const [, label = "", link = ""] = named;
      const target = asPath(join(dirname(file), link));
      const source = examples.get(target);
      if (source === undefined || target !== `${PLUGIN_DIR}/${EXAMPLES_DIR}/${label}`) {
        findings.push({ file, problem: `${where} names ${label}, but its link resolves to ${target}, which is not that example file` });
        continue;
      }
      while (body.length > 0 && (body[0] ?? "").trim() === "") body.shift();
      while (body.length > 0 && (body.at(-1) ?? "").trim() === "") body.pop();
      if (!`\n${source}\n`.includes(`\n${body.join("\n")}\n`)) {
        findings.push({ file, problem: `${where} is not a verbatim excerpt of ${label}; copy the lines from the example as they are` });
      }
    }
  }
  return findings;
}

/**
 * The words an agent under test must never read in deck-kit, each singular
 * or plural: "eval", "scenario", "persona" and "measurement". Whole words
 * only, so `evaluateScript`, "evaluate", "measure" and "personal" are fine.
 */
const MEASUREMENT_WORDS = /\b(?:evals?|scenarios?|personas?|measurements?)\b/i;

/**
 * Check that nothing the plugin hands a user's agent says it can be an eval,
 * or names the scenario, persona or measurement one is made of.
 * A real user's agent is never in one, and an agent told it might be acts on
 * it (it declined a look at real data "in this eval run"). A rule about tests
 * stays a rule about tests and checks; it does not name a measurement.
 *
 * @param texts - Plugin files keyed by path, markdown and examples alike.
 * @returns One finding per file that holds the word, naming its first line.
 */
export function checkNoMeasurementWords(texts: ReadonlyMap<string, string>): Finding[] {
  const findings: Finding[] = [];
  for (const [file, text] of texts) {
    const lines = text.split("\n");
    const line = lines.findIndex((candidate) => MEASUREMENT_WORDS.test(candidate));
    if (line !== -1) {
      findings.push({ file, problem: `line ${String(line + 1)} speaks of an eval, a scenario, a persona or a measurement; what an agent reads here is true of a real user's run, so say what is true for the user or leave it out` });
    }
  }
  return findings;
}

/** A six-digit hex colour, split into its red, green and blue channels. */
const GREY_HEX = /#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})\b/gi;

/** What an example says, beside a grey, to mark it as its own design's choice. */
const OWN_CHOICE = /\bthis example design's own\b/i;

/**
 * Whether a hex colour is a grey that is neither black nor white: every
 * channel mid-range and within a small spread. Such a colour on a text is a
 * choice of the design, not the palette's text colour.
 */
function isGrey(hex: RegExpMatchArray): boolean {
  const channels = [hex[1], hex[2], hex[3]].map((channel) => Number.parseInt(channel ?? "0", 16));
  return channels.every((channel) => channel >= 0x30 && channel <= 0xd0) && Math.max(...channels) - Math.min(...channels) <= 0x10;
}

/**
 * Check that a grey in the example project is marked as that design's own
 * choice. A design's palette sets the colour of every text it does not colour
 * itself, so an agent that copies an example's grey words copies a choice the
 * palette never made. A grey is marked by a comment on its line or the line
 * before saying it is this example design's own.
 *
 * @param examples - The example project's files, keyed by path.
 * @returns One finding per unmarked grey, naming its line.
 */
export function checkGreyIsMarked(examples: ReadonlyMap<string, string>): Finding[] {
  const findings: Finding[] = [];
  for (const [file, text] of examples) {
    if (!/\.tsx?$/.test(file) || file.includes("/test/")) continue;
    const lines = text.split("\n");
    lines.forEach((line, index) => {
      if (![...line.matchAll(GREY_HEX)].some(isGrey)) return;
      if (OWN_CHOICE.test(line) || OWN_CHOICE.test(lines[index - 1] ?? "")) return;
      findings.push({ file, problem: `line ${String(index + 1)} draws a grey without saying it is this example design's own choice; a design's palette sets the colour of every text the design does not colour itself` });
    });
  }
  return findings;
}

/**
 * Check that a text which says a press may be "a list in order" also says the
 * list does not wait. A list starts each action and moves on, so a step that
 * must wait for the one before cannot be a later item of it; an agent that
 * reads "in order" as "one after the other" ends a mode before its keys are
 * sent.
 *
 * @param texts - Plugin markdown keyed by path.
 * @returns One finding per mention that its paragraph leaves unqualified.
 */
export function checkListDoesNotWait(texts: ReadonlyMap<string, string>): Finding[] {
  const findings: Finding[] = [];
  for (const [file, text] of texts) {
    const lines = text.split("\n");
    lines.forEach((line, index) => {
      if (!/\ba list (?:of them )?in order\b/i.test(line)) return;
      let end = index + 1;
      while (end < lines.length && lines[end] !== "" && !/^\s*- /.test(lines[end] ?? "")) end += 1;
      const paragraph = lines.slice(index, end).join(" ");
      if (!/does not wait/i.test(paragraph)) {
        findings.push({ file, problem: `line ${String(index + 1)} says "a list in order" without saying the list does not wait for each action to finish, or what to do when a later step must wait` });
      }
    });
  }
  return findings;
}

/** Abbreviations whose full stop does not end a sentence. */
const ABBREVIATION = /\b(?:e\.g|i\.e|etc|vs|cf)$/i;

/** Where the first sentence in `text` ends: the index of its closing punctuation, or -1 when it runs on. */
function sentenceEnd(text: string): number {
  for (const match of text.matchAll(/[.!?](?=\s|$)/g)) {
    if (!ABBREVIATION.test(text.slice(0, match.index))) return match.index;
  }
  return -1;
}

/**
 * A text's prose sentences, each with whitespace collapsed and the line it
 * starts on. A blank line, a bullet or a heading ends a sentence, and a
 * heading is a sentence of its own, so one that breaks across lines is read
 * whole and two paragraphs never join. A full stop after an abbreviation
 * such as "e.g." does not end one. Code is not prose and is left out: a
 * block fenced with three or more backticks or tildes, and a block indented four spaces or a tab
 * after a blank line (a nested bullet so indented is still prose).
 */
function sentencesOf(text: string): { readonly line: number; readonly text: string }[] {
  const out: { line: number; text: string }[] = [];
  let current = "";
  let start = 0;
  let fence: string | undefined;
  let afterBlank = true;
  let inIndented = false;
  const flush = () => {
    if (current !== "") out.push({ line: start + 1, text: current });
    current = "";
  };
  text.split("\n").forEach((raw, index) => {
    const trimmed = raw.trim();
    const marker = /^(`{3,}|~{3,})/.exec(trimmed)?.[1];
    if (fence !== undefined) {
      if (marker?.startsWith(fence) === true) fence = undefined;
      return;
    }
    if (marker !== undefined) {
      flush();
      fence = marker;
      return;
    }
    const bullet = /^(?:[-*]|\d+\.)\s/.test(trimmed);
    const indented = /^(?: {4}|\t)/.test(raw) && trimmed !== "" && !bullet;
    inIndented = indented && (afterBlank || inIndented);
    afterBlank = trimmed === "";
    if (inIndented) {
      flush();
      return;
    }
    const heading = trimmed.startsWith("#");
    if (trimmed === "" || bullet || heading) flush();
    let rest = trimmed.replace(/^(?:[-*]|\d+\.)\s+/, "");
    while (rest !== "") {
      if (current === "") start = index;
      const end = sentenceEnd(rest);
      const piece = end === -1 ? rest : rest.slice(0, end + 1);
      current = current === "" ? piece : `${current} ${piece}`;
      if (end === -1) break;
      flush();
      rest = rest.slice(end + 1).trim();
    }
    if (heading) flush();
  });
  flush();
  return out;
}

/** A verb for what a run hands back: it returns or resolves to it, in any tense. */
const RETURNS = /\b(?:return(?:s|ed|ing)?|resolv(?:e[sd]?|ing))\b/i;

/** The follow-on handed back by a run, in the words deck-kit once taught it. */
const RUN_RETURNS_THE_FOLLOW_ON = [/\bfollow-on(?:,| is| are)? (?:returned|resolved) by\b/i, /\bruns? (?:return(?:s|ed|ing)?|resolv(?:e[sd]?|ing)(?: to)?) (?:the|its) follow-on\b/i];

/**
 * A message (or step, or follow-on) handed to an action or its run as its
 * payload: put in, or passed as, the payload, a payload that holds it, a
 * message tied to the action through a payload either way round, or the run
 * handed the message outright.
 */
const MESSAGE_AS_PAYLOAD = [
  /\b(?:message|step|follow-on)s?\b[^.;]*?\b(?:in|as|into)\b (?:the |its |an? )?(?:action's |run's )?payload\b/i,
  /\bpayload (?:is|holds|carries) (?:the|a|its) (?:message|step|follow-on)\b/i,
  /\b(?:message|step|follow-on)s? whose payload (?:is|holds|carries|names) (?:the|its|an?) action\b(?!')/i,
  /\b(?:give|hand|pass)(?:s|ing)? (?:the|its|an?) (?:action|run) (?:the|a|its) (?:message|step|follow-on)\b/i,
];

/**
 * Whether a sentence teaches the payload route: a run that returns or
 * resolves to a message, where the message is what the press handed the
 * action in its payload. A sentence about a message's own payload, or a
 * handler that returns state, is not the route.
 */
const teachesPayloadRoute = (sentence: string): boolean => /\bruns?\b/i.test(sentence) && RETURNS.test(sentence) && MESSAGE_AS_PAYLOAD.some((pattern) => pattern.test(sentence));

/**
 * Check that the plugin teaches one way for a step to wait until an action's
 * run has worked: the follow-on the press gives the action's `Do` with
 * `whenWorked`. The other way, where the press hands the run a message in its
 * payload and the run returns it, ties the curator's action to a key's UI
 * state and its message, so an agent taught both picks either. Each sentence
 * is read whole, across line breaks, and refused when it has a run return the
 * follow-on, or a run return a message handed to it in the action's payload.
 * It reads the route's shape, so it refuses that route however it is worded
 * around those parts; a sentence that never ties the message to the payload
 * or to the run it was handed to gets through.
 *
 * @param texts - Plugin markdown keyed by path.
 * @returns One finding per sentence that teaches the route, naming the line it starts on.
 */
export function checkOneWayToWait(texts: ReadonlyMap<string, string>): Finding[] {
  const findings: Finding[] = [];
  const advice = "a step that waits for an action's run is that action's follow-on, given with `whenWorked`";
  for (const [file, text] of texts) {
    for (const sentence of sentencesOf(text)) {
      const line = `line ${String(sentence.line)}`;
      if (RUN_RETURNS_THE_FOLLOW_ON.some((pattern) => pattern.test(sentence.text))) {
        findings.push({ file, problem: `${line} teaches a run that returns the follow-on; ${advice}` });
      } else if (teachesPayloadRoute(sentence.text)) {
        findings.push({ file, problem: `${line} teaches a run that returns a message the press passed in the action's payload; ${advice}` });
      }
    }
  }
  return findings;
}

/** The plugin as read from disk. */
export interface PluginFiles {
  readonly manifest: string | undefined;
  readonly marketplace: string | undefined;
  /** Agent files keyed by path relative to the workspace root. */
  readonly agents: ReadonlyMap<string, string>;
  /** Skill directories (relative to the workspace root) to their `SKILL.md` text, or `undefined` when missing. */
  readonly skills: ReadonlyMap<string, string | undefined>;
  /** Every markdown file under the plugin, keyed by path relative to the workspace root. */
  readonly markdown: ReadonlyMap<string, string>;
  /** Every path under the plugin (files and directories), relative to the workspace root. */
  readonly paths: ReadonlySet<string>;
  /** Every file of the example project, keyed by path relative to the workspace root. */
  readonly examples: ReadonlyMap<string, string>;
}

async function readIfPresent(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return undefined;
  }
}

/**
 * Read the plugin from the workspace.
 *
 * @param root - The workspace root.
 */
export async function readPlugin(root: string): Promise<PluginFiles> {
  const pluginRoot = join(root, PLUGIN_DIR);
  const agents = new Map<string, string>();
  const skills = new Map<string, string | undefined>();
  const markdown = new Map<string, string>();
  const examples = new Map<string, string>();
  const paths = new Set<string>([PLUGIN_DIR]);

  async function walk(dir: string): Promise<void> {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      const rel = relative(root, path).split(sep).join("/");
      paths.add(rel);
      if (entry.isDirectory()) {
        await walk(path);
      } else if (entry.isFile() && rel.startsWith(`${PLUGIN_DIR}/${EXAMPLES_DIR}/`) && !entry.name.endsWith(".md")) {
        examples.set(rel, await readFile(path, "utf8"));
      } else if (entry.isFile() && entry.name.endsWith(".md")) {
        markdown.set(rel, await readFile(path, "utf8"));
      }
    }
  }
  await walk(pluginRoot);

  for (const [rel, text] of markdown) {
    if (rel.startsWith(`${PLUGIN_DIR}/agents/`)) {
      agents.set(rel, text);
    }
  }
  const skillsDir = join(pluginRoot, "skills");
  try {
    for (const entry of await readdir(skillsDir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        const rel = `${PLUGIN_DIR}/skills/${entry.name}`;
        skills.set(rel, markdown.get(`${rel}/SKILL.md`));
      }
    }
  } catch {
    // no skills directory: reported by checkPlugin
  }

  return {
    manifest: await readIfPresent(join(pluginRoot, ".claude-plugin", "plugin.json")),
    marketplace: await readIfPresent(join(root, ".claude-plugin", "marketplace.json")),
    agents,
    skills,
    markdown,
    paths,
    examples,
  };
}

/**
 * Every structural check on the plugin as read.
 *
 * @returns The findings, empty when the plugin is sound.
 */
export function checkPlugin(files: PluginFiles): Finding[] {
  const findings: Finding[] = [...checkManifest(files.manifest), ...checkMarketplace(files.marketplace)];

  if (files.agents.size === 0) {
    findings.push({ file: `${PLUGIN_DIR}/agents`, problem: "no agent definitions" });
  }
  for (const [file, text] of files.agents) {
    findings.push(...checkAgent(file, text));
  }
  for (const role of ROLES) {
    const file = `${PLUGIN_DIR}/agents/${role.name}.md`;
    const text = files.agents.get(file);
    if (text === undefined) {
      findings.push({ file, problem: `the ${role.name} is missing` });
      continue;
    }
    const frontmatter = parseFrontmatter(text);
    if (frontmatter !== undefined) {
      findings.push(...checkRole(role, file, frontmatter.body), ...checkRoleTools(role, file, frontmatter.fields));
    }
  }
  const readerFile = `${PLUGIN_DIR}/agents/${READER}.md`;
  const readerText = files.agents.get(readerFile);
  if (readerText === undefined) {
    findings.push({ file: readerFile, problem: "the reader is missing" });
  } else {
    const frontmatter = parseFrontmatter(readerText);
    if (frontmatter !== undefined) {
      findings.push(...checkReaderTools(readerFile, frontmatter.fields));
    }
  }

  if (files.skills.size === 0) {
    findings.push({ file: `${PLUGIN_DIR}/skills`, problem: "no skills" });
  }
  for (const [dir, text] of files.skills) {
    findings.push(...checkSkill(dir, text));
  }

  findings.push(...checkReferences(files.markdown, (path) => files.paths.has(path)));
  findings.push(...checkQuotes(files.markdown, files.examples));
  findings.push(...checkNoMeasurementWords(new Map([...files.markdown, ...files.examples])));
  findings.push(...checkGreyIsMarked(files.examples));
  findings.push(...checkListDoesNotWait(files.markdown));
  findings.push(...checkOneWayToWait(files.markdown));
  return findings;
}

/**
 * Check that the example project keeps to its places, by the check a user
 * project runs. Each violation is a finding on the example project
 * (`deck-kit/examples`), whose problem is the violation as the command
 * prints it, starting with the module's path inside the project and its
 * line. So a skill can never quote an example that breaks the rules it
 * teaches.
 *
 * @param root - The workspace root.
 */
export async function checkExamplePlaces(root: string): Promise<Finding[]> {
  const examples = `${PLUGIN_DIR}/${EXAMPLES_DIR}`;
  const violations = await checkPlaces(join(root, examples));
  return violations.map((violation) => ({ file: examples, problem: formatPlaceViolation(violation) }));
}

/** What running the official validator came to. */
export type OfficialVerdict =
  | { readonly status: "ok"; readonly detail: string }
  | { readonly status: "failed"; readonly detail: string }
  | { readonly status: "skipped"; readonly detail: string };

/** Whether an executable of that name sits in any `PATH` directory. */
export async function onPath(command: string, path = process.env["PATH"] ?? ""): Promise<boolean> {
  for (const dir of path.split(delimiter).filter((entry) => entry !== "")) {
    try {
      await access(join(dir, command), constants.X_OK);
      return true;
    } catch {
      // not in this directory
    }
  }
  return false;
}

const run = promisify(execFile);

/** A child process's captured stream as text; anything that is not a string is nothing. */
function textOf(stream: unknown): string {
  return typeof stream === "string" ? stream : "";
}

/**
 * Run `claude plugin validate --strict` on the plugin and on the marketplace
 * when the `claude` command is present. Its absence is a skip, said aloud,
 * because CI has no `claude` and the structural checks are what hold there.
 *
 * @param root - The workspace root.
 */
export async function officialValidation(root: string): Promise<OfficialVerdict> {
  if (!(await onPath("claude"))) {
    return { status: "skipped", detail: "the `claude` command is not on the PATH; `claude plugin validate --strict` was not run" };
  }
  const targets = [PLUGIN_DIR, "."];
  for (const target of targets) {
    try {
      await run("claude", ["plugin", "validate", "--strict", target], { cwd: root, encoding: "utf8", timeout: 120_000, maxBuffer: 16 * 1024 * 1024 });
    } catch (error: unknown) {
      const output = isRecord(error) ? `${textOf(error["stdout"])}${textOf(error["stderr"])}` : String(error);
      return { status: "failed", detail: `claude plugin validate --strict ${target}:\n${output.trim()}` };
    }
  }
  return { status: "ok", detail: `claude plugin validate --strict passed on ${targets.join(" and ")}` };
}

/**
 * The report as the command prints it: one line per finding, then the
 * official validator's verdict.
 */
export function formatReport(findings: readonly Finding[], official: OfficialVerdict): string[] {
  const lines = findings.map((finding) => `deck-kit: ${finding.file}: ${finding.problem}`);
  const label = official.status === "ok" ? "ok" : official.status === "failed" ? "FAILED" : "skipped";
  lines.push(`deck-kit: ${label}: ${official.detail}`);
  return lines;
}

/** Whether `stat` succeeds for a path. Exported for the command. */
export async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}
