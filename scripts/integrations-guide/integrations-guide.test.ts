/**
 * Tests for the integrations guide check.
 *
 * The table parser, the prose scan and the version rule are tested on
 * small guides written here; the registry and the `PATH` are stubbed so no
 * test touches the network or depends on the machine. The real guide under
 * `deck-kit/integrations/` is then read from disk and must parse, list every
 * route its prose names, state the versions the entry was written against,
 * and make credential cleanup conditional on every consumer having switched.
 *
 * @see https://github.com/npm/registry/blob/main/docs/REGISTRY-API.md for the
 * packument shape (`versions`, `dist-tags.latest`) the registry lookup reads.
 * @see https://semver.org/ for the version form and the prerelease rule.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  type CheckEnvironment,
  checkGuide,
  findMentions,
  findUnlistedMentions,
  formatReport,
  npmRegistryLookup,
  parseRouteTables,
  readGuide,
  readRegistryDocument,
  reportOk,
  type RegistryAnswer,
  satisfiesAtLeast,
  verifyRoute,
} from "./integrations-guide.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const GUIDE_DIR = join(ROOT, "deck-kit", "integrations");

const TABLE = `# An app

| Route | Kind | Name | At least | Role |
| --- | --- | --- | --- | --- |
| macts | npm | \`@macts/cli\` | 0.2.0 | design time |
| ofocus | npm | \`ofocus\` | 0.7.0 | design time |
| hand-written | command | \`osascript\` | - | last resort |

Prose after the table.
`;

function guide(entries: Record<string, string>): Map<string, string> {
  return new Map(Object.entries(entries));
}

function registryWith(packages: Record<string, RegistryAnswer>): CheckEnvironment["registry"] {
  return (name) => Promise.resolve(packages[name] ?? { status: "missing" });
}

const found = (...versions: string[]): RegistryAnswer => ({
  status: "found",
  versions,
  latest: versions.at(-1),
});

describe("parseRouteTables", () => {
  it("reads every row of a route table, with the command row carrying no version", () => {
    const { rows, malformed } = parseRouteTables(guide({ "app.md": TABLE }));
    expect(malformed).toEqual([]);
    expect(rows).toEqual([
      { route: "macts", kind: "npm", name: "@macts/cli", atLeast: "0.2.0", role: "design time", file: "app.md" },
      { route: "ofocus", kind: "npm", name: "ofocus", atLeast: "0.7.0", role: "design time", file: "app.md" },
      { route: "hand-written", kind: "command", name: "osascript", atLeast: undefined, role: "last resort", file: "app.md" },
    ]);
  });

  it("ignores a table with a different header", () => {
    const other = "| Tool | Description |\n| --- | --- |\n| `inbox_add` | Add a task |\n";
    expect(parseRouteTables(guide({ "app.md": other })).rows).toEqual([]);
  });

  it("reports a row whose kind is neither npm nor command", () => {
    const text = TABLE.replace("| npm | `ofocus`", "| brew | `ofocus`");
    const { malformed } = parseRouteTables(guide({ "app.md": text }));
    expect(malformed).toHaveLength(1);
    expect(malformed[0]?.problem).toContain('"brew"');
  });

  it("reports a name that is not in backticks", () => {
    const text = TABLE.replace("`@macts/cli`", "@macts/cli");
    expect(parseRouteTables(guide({ "app.md": text })).malformed[0]?.problem).toBe("Name must be in backticks");
  });

  it("reports an npm row without a version and a command row with one", () => {
    const text = TABLE.replace("| 0.7.0 |", "| latest |").replace("| - | last resort", "| 1.0 | last resort");
    const { malformed } = parseRouteTables(guide({ "app.md": text }));
    expect(malformed.map((row) => row.problem)).toEqual([
      'At least must be a version like 0.2.0, found "latest"',
      'At least must be "-" for a command, found "1.0"',
    ]);
  });

  it("reads tables from several files, in file-name order", () => {
    const second = TABLE.replace("@macts/cli", "@macts/notes").replace("| ofocus |", "| other |");
    const { rows } = parseRouteTables(guide({ "b.md": TABLE, "a.md": second }));
    expect(rows.map((row) => `${row.file}:${row.name}`)).toEqual([
      "b.md:@macts/cli",
      "b.md:ofocus",
      "b.md:osascript",
      "a.md:@macts/notes",
      "a.md:ofocus",
      "a.md:osascript",
    ]);
  });
});

describe("findMentions", () => {
  it("finds a scoped package named in prose, stripping a subpath", () => {
    const mentions = findMentions(guide({ "a.md": "Import the contract from `@macts/omnifocus/contract`." }));
    expect(mentions).toEqual([{ kind: "npm", name: "@macts/omnifocus", file: "a.md" }]);
  });

  it.each([
    "Use [the client](https://www.npmjs.com/package/ofocus).",
    "Use https://npmjs.com/package/ofocus for the client.",
    "See <https://www.npmjs.com/package/ofocus/?activeTab=readme#readme>.",
  ])("finds an unscoped package explicitly identified by its npm package page: %s", (text) => {
    expect(findMentions(guide({ "a.md": text }))).toEqual([{ kind: "npm", name: "ofocus", file: "a.md" }]);
  });

  it.each([".", ",", ";", ":", "!", "?"])("keeps punctuation within a package name when bare prose ends with %s", (punctuation) => {
    expect(findMentions(guide({ "a.md": `See https://npmjs.com/package/one.tool_2-name${punctuation} then continue.` }))).toEqual([
      { kind: "npm", name: "one.tool_2-name", file: "a.md" },
    ]);
  });

  it.each([
    "See [the client](https://npmjs.com/package/one.tool_2-name.).",
    "See <https://npmjs.com/package/one.tool_2-name.>.",
    "See `https://npmjs.com/package/one.tool_2-name.`.",
  ])("keeps punctuation that belongs to an explicitly delimited package URL: %s", (text) => {
    expect(findMentions(guide({ "a.md": text }))).toEqual([{ kind: "npm", name: "one.tool_2-name.", file: "a.md" }]);
  });

  it.each([
    "See https://npmjs.com/package/one.tool_2-name_ for the client.",
    "See *https://npmjs.com/package/one.tool_2-name_* for the client.",
    "See _https://npmjs.com/package/one.tool_2-name__ for the client.",
    "See [the client](https://npmjs.com/package/one.tool_2-name_).",
    "See <https://npmjs.com/package/one.tool_2-name_>.",
    "See `https://npmjs.com/package/one.tool_2-name_`.",
    "See \\_https://npmjs.com/package/one.tool_2-name_ for the client.",
    "word_https://npmjs.com/package/one.tool_2-name_ for the client.",
  ])("preserves name punctuation instead of mistaking it for a Markdown wrapper: %s", (text) => {
    expect(findMentions(guide({ "a.md": text }))).toEqual([{ kind: "npm", name: "one.tool_2-name_", file: "a.md" }]);
  });

  it.each([
    "See [the client](https://npmjs.com/package/zod**).",
    "See <https://npmjs.com/package/zod|>.",
    "See `https://npmjs.com/package/zod]`.",
  ])("does not turn literal URL characters into Markdown boundaries: %s", (text) => {
    expect(findMentions(guide({ "a.md": text }))).toEqual([]);
  });

  it.each([
    "<https://npmjs.com/package/one.tool(extra)>",
    "`https://npmjs.com/package/one.tool(extra)`",
    "[the client](https://npmjs.com/package/one.tool(extra))",
    "https://npmjs.com/package/one.tool(extra)",
  ])("does not invent a package from a prefix of a complete URL: %s", (text) => {
    expect(findMentions(guide({ "a.md": text }))).toEqual([]);
  });

  it("does not carry a surrounding emphasis wrapper into the following unwrapped URL", () => {
    const text = "_See https://npmjs.com/package/ofocus_ and https://npmjs.com/package/one.tool_2-name_";
    expect(findMentions(guide({ "a.md": text })).map((mention) => mention.name)).toEqual(["ofocus", "one.tool_2-name_"]);
  });

  it("closes a delimiter run in separate pieces before the following unwrapped URL", () => {
    const text = "***https://npmjs.com/package/ofocus* is useful** and https://npmjs.com/package/one.tool_2-name_";
    expect(findMentions(guide({ "a.md": text })).map((mention) => mention.name)).toEqual(["ofocus", "one.tool_2-name_"]);
  });

  it.each([
    "*https://npmjs.com/package/zod\\*",
    "***https://npmjs.com/package/zod\\* is useful**",
  ])("does not strip an escaped closing marker into a different URL identity: %s", (text) => {
    expect(findMentions(guide({ "a.md": text }))).toEqual([]);
  });

  it.each([
    "\\_See https://npmjs.com/package/one.tool_2-name_",
    "word_See https://npmjs.com/package/one.tool_2-name_",
  ])("does not let escaped or intraword surrounding markers alter a URL name: %s", (text) => {
    expect(findMentions(guide({ "a.md": text }))).toEqual([{ kind: "npm", name: "one.tool_2-name_", file: "a.md" }]);
  });

  it.each([
    '"https://npmjs.com/package/one.tool_2-name_."',
    "_See `https://npmjs.com/package/one.tool_2-name_.`_",
  ])("preserves a single literal target inside surrounding prose markup: %s", (text) => {
    expect(findMentions(guide({ "a.md": text }))).toEqual([{ kind: "npm", name: "one.tool_2-name_.", file: "a.md" }]);
  });

  it("does not interpret emphasis markers in code prose as URL formatting", () => {
    const text = "_See `**code phrase https://npmjs.com/package/one.tool_2-name_**`_";
    expect(findMentions(guide({ "a.md": text }))).toEqual([]);
  });

  it("does not carry unmatched emphasis into a separate prose paragraph", () => {
    const text = "_Unclosed prose\n\nhttps://npmjs.com/package/one.tool_2-name_";
    expect(findMentions(guide({ "a.md": text }))).toEqual([{ kind: "npm", name: "one.tool_2-name_", file: "a.md" }]);
  });

  it("keeps surrounding emphasis context inside ordinary quoted prose", () => {
    const text = '"**See https://npmjs.com/package/ofocus** and https://npmjs.com/package/zod"';
    expect(findMentions(guide({ "a.md": text })).map((mention) => mention.name)).toEqual(["ofocus", "zod"]);
  });

  it("deduplicates scoped package links with existing mentions and keeps framework packages excluded", () => {
    const text = "Use `@macts/cli` from [npm](https://www.npmjs.com/package/@macts/cli), or `npm install @macts/cli`. The deck uses https://npmjs.com/package/@liquideck/core.";
    expect(findMentions(guide({ "a.md": text }))).toEqual([{ kind: "npm", name: "@macts/cli", file: "a.md" }]);
  });

  it.each([
    "https://npmjs.com/",
    "https://www.npmjs.com/search?q=ofocus",
    "https://npmjs.com/packages/ofocus",
    "https://npmjs.com/package/",
    "https://npmjs.com/package/ofocus/readme",
    "https://npmjs.com.example/package/ofocus",
    "https://www.npmjs.com.example/package/ofocus",
    "https://example.test/package/ofocus",
    "https://example.test/?next=https://npmjs.com/package/ofocus",
    "https://npmjs.com:8080/package/ofocus",
  ])("does not infer a package from an unrelated host or a non-package page: %s", (url) => {
    expect(findMentions(guide({ "a.md": `See [the documentation](${url}).` }))).toEqual([]);
  });

  it("finds the packages of install commands, inline and fenced, without flags or versions", () => {
    const text = "Run `npm install -g ofocus@0.7.0`.\n\n```bash\npnpm add @ofocus/sdk@^0.8.0 zod # a comment\nnpx @ofocus/mcp\n```\n";
    const names = findMentions(guide({ "a.md": text })).map((mention) => mention.name);
    expect(names).toEqual(["@ofocus/sdk", "@ofocus/mcp", "zod", "ofocus"]);
  });

  it("treats osascript as a command route wherever the word appears", () => {
    const mentions = findMentions(guide({ "a.md": "Each call runs `osascript` under the hood." }));
    expect(mentions).toEqual([{ kind: "command", name: "osascript", file: "a.md" }]);
  });

  // Issue #119: the guide could not name the package that holds the secret
  // store, because every scoped name in prose was read as an app route.
  it("does not take the framework's own @liquideck packages for routes, in prose or in an install command", () => {
    const text = "The store is `userSecrets` from `@liquideck/secrets`.\n\n```bash\npnpm add @liquideck/core@^1.0.0\n```\n";
    expect(findMentions(guide({ "a.md": text }))).toEqual([]);
  });

  it("still takes any other scoped name for a route, a lookalike of the framework's scope included", () => {
    const text = "See `@liquideck-labs/secrets`, `@liquidecks/secrets`, `@macts/notes` and `@acme/liquideck`.";
    expect(findMentions(guide({ "a.md": text })).map((mention) => mention.name)).toEqual([
      "@liquideck-labs/secrets",
      "@liquidecks/secrets",
      "@macts/notes",
      "@acme/liquideck",
    ]);
  });

  it("fails a guide that names a scoped package with no route beside one of the framework's", () => {
    const files = guide({ "a.md": `${TABLE}\nStore it with \`@liquideck/secrets\`; read tasks with \`@acme/tasks\`.\n` });
    const { rows } = parseRouteTables(files);
    expect(findUnlistedMentions(rows, findMentions(files)).map((mention) => mention.name)).toEqual(["@acme/tasks"]);
  });

  it("does not take a URL scheme or an unscoped word for a route", () => {
    expect(findMentions(guide({ "a.md": "Open `omnifocus:///forecast`; the ofocus repo is on GitHub." }))).toEqual([]);
  });
});

describe("findUnlistedMentions", () => {
  it("fails a route named in prose but absent from every table", () => {
    const prose = "The in-process route is `@ofocus/sdk`.";
    const files = guide({ "a.md": TABLE, "b.md": prose });
    const unlisted = findUnlistedMentions(parseRouteTables(files).rows, findMentions(files));
    expect(unlisted).toEqual([{ kind: "npm", name: "@ofocus/sdk", file: "b.md" }]);
  });

  it("passes when every mention has a row somewhere in the directory", () => {
    const prose = "Install `@macts/cli`, then `npm install -g ofocus`, then fall back to osascript.";
    const files = guide({ "a.md": TABLE, "b.md": prose });
    expect(findUnlistedMentions(parseRouteTables(files).rows, findMentions(files))).toEqual([]);
  });
});

describe("satisfiesAtLeast", () => {
  it("accepts the stated version and anything newer", () => {
    expect(satisfiesAtLeast("0.2.0", "0.2.0")).toBe(true);
    expect(satisfiesAtLeast("0.2.1", "0.2.0")).toBe(true);
    expect(satisfiesAtLeast("0.3.0", "0.2.0")).toBe(true);
    expect(satisfiesAtLeast("1.0.0", "0.2.0")).toBe(true);
    expect(satisfiesAtLeast("0.10.0", "0.9.0")).toBe(true);
  });

  it("rejects anything older", () => {
    expect(satisfiesAtLeast("0.1.9", "0.2.0")).toBe(false);
    expect(satisfiesAtLeast("0.2.0", "0.2.1")).toBe(false);
  });

  it("rejects a prerelease, even one that sorts above the stated version", () => {
    expect(satisfiesAtLeast("0.0.0-stage", "0.2.0")).toBe(false);
    expect(satisfiesAtLeast("0.3.0-beta.1", "0.2.0")).toBe(false);
  });

  it("rejects what is not a version", () => {
    expect(satisfiesAtLeast("latest", "0.2.0")).toBe(false);
    expect(satisfiesAtLeast("0.2", "0.2.0")).toBe(false);
  });
});

describe("verifyRoute", () => {
  const row = { route: "macts", kind: "npm", name: "@macts/cli", atLeast: "0.2.0", role: "", file: "a.md" } as const;
  const command = { route: "hand-written", kind: "command", name: "osascript", atLeast: undefined, role: "", file: "a.md" } as const;
  const base: CheckEnvironment = { platform: "darwin", registry: registryWith({}), command: () => Promise.resolve(true) };

  it("passes an npm route the registry serves at the stated version or newer", async () => {
    const env = { ...base, registry: registryWith({ "@macts/cli": found("0.0.0-stage", "0.2.0") }) };
    expect(await verifyRoute(row, env)).toMatchObject({ status: "ok", detail: "at least 0.2.0 (latest 0.2.0)" });
  });

  it("fails an npm route the registry does not know", async () => {
    expect(await verifyRoute(row, base)).toMatchObject({ status: "failed", detail: "not on the npm registry" });
  });

  it("fails an npm route whose published versions are all older or prereleases", async () => {
    const env = { ...base, registry: registryWith({ "@macts/cli": found("0.1.0", "0.2.0-rc.1") }) };
    expect(await verifyRoute(row, env)).toMatchObject({
      status: "failed",
      detail: "no version at or above 0.2.0 (latest 0.2.0-rc.1)",
    });
  });

  it("skips, naming the reason, when the registry is unreachable", async () => {
    const env = { ...base, registry: () => Promise.resolve({ status: "unreachable", reason: "fetch failed" } as const) };
    expect(await verifyRoute(row, env)).toMatchObject({ status: "skipped", detail: "registry unreachable: fetch failed" });
  });

  it("checks a command on the PATH on macOS", async () => {
    expect(await verifyRoute(command, base)).toMatchObject({ status: "ok" });
    expect(await verifyRoute(command, { ...base, command: () => Promise.resolve(false) })).toMatchObject({
      status: "failed",
      detail: "not found on the PATH",
    });
  });

  it("skips a command off macOS, saying so", async () => {
    expect(await verifyRoute(command, { ...base, platform: "linux" })).toMatchObject({
      status: "skipped",
      detail: "commands are only checked on macOS (this is linux)",
    });
  });
});

describe("checkGuide and the report", () => {
  const env: CheckEnvironment = {
    platform: "darwin",
    registry: registryWith({ "@macts/cli": found("0.2.0"), ofocus: found("0.7.0") }),
    command: () => Promise.resolve(true),
  };

  it("passes a guide whose rows all resolve and whose prose names only listed routes", async () => {
    const report = await checkGuide(guide({ "a.md": TABLE }), env);
    expect(reportOk(report)).toBe(true);
    expect(formatReport(report)).toEqual([
      "integrations-guide: ok: npm @macts/cli 0.2.0: at least 0.2.0 (latest 0.2.0)",
      "integrations-guide: ok: npm ofocus 0.7.0: at least 0.7.0 (latest 0.7.0)",
      "integrations-guide: ok: command osascript: on the PATH",
    ]);
  });

  it("fails a guide with no route table at all", async () => {
    const report = await checkGuide(guide({ "a.md": "# Nothing here\n" }), env);
    expect(reportOk(report)).toBe(false);
    expect(formatReport(report)).toEqual(["integrations-guide: no route table found; every entry needs one."]);
  });

  it("fails on an unlisted mention and names the file", async () => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": "Use `@ofocus/sdk`." }), env);
    expect(reportOk(report)).toBe(false);
    expect(formatReport(report)[0]).toBe('integrations-guide: b.md: names npm route "@ofocus/sdk" in prose but no route table lists it.');
  });

  it("fails when prose links an unscoped npm package without a route row", async () => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": "Use [the client](https://www.npmjs.com/package/zod)." }), env);
    expect(reportOk(report)).toBe(false);
    expect(report.unlisted).toEqual([{ kind: "npm", name: "zod", file: "b.md" }]);
    expect(formatReport(report)[0]).toBe('integrations-guide: b.md: names npm route "zod" in prose but no route table lists it.');
  });

  it("passes a listed package when its bare npm URL ends a sentence", async () => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": "See https://npmjs.com/package/ofocus." }), env);
    expect(reportOk(report)).toBe(true);
    expect(report.unlisted).toEqual([]);
  });

  it.each([
    "_See https://npmjs.com/package/ofocus_",
    "_See\nhttps://npmjs.com/package/ofocus_",
    "__See https://npmjs.com/package/ofocus__",
    "**See _the page https://npmjs.com/package/ofocus_**",
    "___https://npmjs.com/package/ofocus_ is useful__",
    "___https://npmjs.com/package/ofocus__ is useful_",
  ])("passes a listed package when emphasis starts before its preceding prose: %s", async (prose) => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": prose }), env);
    expect(reportOk(report)).toBe(true);
    expect(report.unlisted).toEqual([]);
  });

  it("fails an unlisted package when its bare npm URL precedes a comma", async () => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": "See https://npmjs.com/package/zod, then use the client." }), env);
    expect(reportOk(report)).toBe(false);
    expect(report.unlisted).toEqual([{ kind: "npm", name: "zod", file: "b.md" }]);
    expect(formatReport(report)[0]).toBe('integrations-guide: b.md: names npm route "zod" in prose but no route table lists it.');
  });

  it.each([
    "**https://npmjs.com/package/zod**",
    "*https://npmjs.com/package/zod*",
    "__https://npmjs.com/package/zod__",
    "_https://npmjs.com/package/zod_",
    "***https://npmjs.com/package/zod***",
    "**_https://npmjs.com/package/zod_**",
    "~~https://npmjs.com/package/zod~~",
    "[https://npmjs.com/package/zod]",
    "[https://npmjs.com/package/zod](https://example.test/)",
    "**[https://npmjs.com/package/zod]**",
    "See **https://npmjs.com/package/zod**, then use the client.",
    "**https://npmjs.com/package/zod**after",
    "**https://npmjs.com/package/zod**,then use the client.",
    "_https://npmjs.com/package/zod_,then use the client.",
    "**See https://npmjs.com/package/zod**",
    "**See\nhttps://npmjs.com/package/zod**",
    "*See https://npmjs.com/package/zod*",
    "_See https://npmjs.com/package/zod_",
    "__See https://npmjs.com/package/zod__",
    "**See _the page https://npmjs.com/package/zod_**",
    "_See **the page https://npmjs.com/package/zod**_",
    "***https://npmjs.com/package/zod* is useful**",
    "***https://npmjs.com/package/zod** is useful*",
    "___https://npmjs.com/package/zod_ is useful__",
    "___https://npmjs.com/package/zod__ is useful_",
    "***See https://npmjs.com/package/zod* is useful**",
    "| Link |\n| --- |\n|https://npmjs.com/package/zod|",
    "| First | Second |\n| --- | --- |\n|https://example.test/|https://npmjs.com/package/zod|",
    "First | Second\n--- | ---\nhttps://example.test/|https://npmjs.com/package/zod",
  ])("cannot hide an unlisted package behind ordinary Markdown formatting: %s", async (prose) => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": prose }), env);
    expect(reportOk(report)).toBe(false);
    expect(report.unlisted).toEqual([{ kind: "npm", name: "zod", file: "b.md" }]);
  });

  it("finds each package URL in adjacent Markdown table cells", async () => {
    const prose = "| First | Second |\n| --- | --- |\n|https://npmjs.com/package/zod|https://npmjs.com/package/lodash|";
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": prose }), env);
    expect(reportOk(report)).toBe(false);
    expect(report.unlisted).toEqual([
      { kind: "npm", name: "zod", file: "b.md" },
      { kind: "npm", name: "lodash", file: "b.md" },
    ]);
  });

  it("finds each package URL in adjacent bracketed prose labels", async () => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": "[https://npmjs.com/package/zod][https://npmjs.com/package/lodash]" }), env);
    expect(reportOk(report)).toBe(false);
    expect(report.unlisted).toEqual([
      { kind: "npm", name: "zod", file: "b.md" },
      { kind: "npm", name: "lodash", file: "b.md" },
    ]);
  });

  it.each([
    "[https://example.test/][https://npmjs.com/package/zod]",
    "[site https://example.test/][https://npmjs.com/package/zod]",
    "[https://npmjs.com/search?q=client][https://npmjs.com/package/zod]",
    "[https://npmjs.com/package/ofocus?activeTab=readme][https://npmjs.com/package/zod]",
    "[tool https://npmjs.com/package/ofocus?activeTab=readme][https://npmjs.com/package/zod]",
    "[https://example.test/?next=[https://npmjs.com/package/lodash]][https://npmjs.com/package/zod]",
    "<https://example.test/?next=(https://npmjs.com/package/lodash)><https://npmjs.com/package/zod>",
  ])("finds an independently bounded URL after a non-package or query-bearing URL: %s", async (prose) => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": prose }), env);
    expect(reportOk(report)).toBe(false);
    expect(report.unlisted).toEqual([{ kind: "npm", name: "zod", file: "b.md" }]);
  });

  it.each([
    '"See https://npmjs.com/package/zod"',
    "Use `the page https://npmjs.com/package/zod`.",
    "<p>https://npmjs.com/package/zod</p>",
  ])("keeps existing prose delimiter boundaries when the URL follows other text: %s", async (prose) => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": prose }), env);
    expect(reportOk(report)).toBe(false);
    expect(report.unlisted).toEqual([{ kind: "npm", name: "zod", file: "b.md" }]);
  });

  it.each([
    { prose: '"https://npmjs.com/package/zod is the client"', names: ["zod"] },
    { prose: "'https://npmjs.com/package/zod is the client'", names: ["zod"] },
    { prose: "`https://npmjs.com/package/zod is the client`", names: ["zod"] },
    { prose: '"https://npmjs.com/package/ofocus and https://npmjs.com/package/zod"', names: ["zod"] },
    { prose: '"https://npmjs.com/package/ofocus\nand https://npmjs.com/package/zod"', names: ["zod"] },
    { prose: '"https://npmjs.com/package/zod then https://npmjs.com/package/lodash"', names: ["zod", "lodash"] },
    { prose: '"https://example.test/?next=(https://npmjs.com/package/lodash) then https://npmjs.com/package/zod"', names: ["zod"] },
    { prose: '"https://example.test/?next=(https://npmjs.com/package/lodash) text https://example.test/?x=1"[https://npmjs.com/package/zod]', names: ["zod"] },
    { prose: "_See https://npmjs.com/package/ofocus and https://npmjs.com/package/zod_", names: ["zod"] },
    { prose: "***https://npmjs.com/package/ofocus* and https://npmjs.com/package/zod**", names: ["zod"] },
    { prose: "**See https://example.test/?next=(https://npmjs.com/package/lodash) and https://npmjs.com/package/zod**", names: ["zod"] },
  ])("finds each URI token inside surrounding quoted or emphasized prose: $prose", async ({ prose, names }) => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": prose }), env);
    expect(reportOk(report)).toBe(false);
    expect(report.unlisted.map((mention) => mention.name)).toEqual(names);
  });

  it.each([
    "<p>https://example.test/?x=1</p><p>https://npmjs.com/package/zod</p>",
    "<div>https://example.test/#fragment</div><span>https://npmjs.com/package/zod</span>",
    "<p>https://npmjs.com/package/ofocus?x=1</p><p>https://npmjs.com/package/zod</p>",
    "<p>https://example.test/?x=1<br/>https://npmjs.com/package/zod</p>",
    "https://example.test/?x=1<br>https://npmjs.com/package/zod",
    '<p>https://example.test/?x=1</p><a href="https://npmjs.com/package/zod">tool</a>',
    '<p>https://example.test/?x=1</p><span data-note=">">https://npmjs.com/package/zod</span>',
  ])("does not let a query-bearing URL consume an independently marked-up URL: %s", async (prose) => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": prose }), env);
    expect(reportOk(report)).toBe(false);
    expect(report.unlisted).toEqual([{ kind: "npm", name: "zod", file: "b.md" }]);
  });

  it.each([
    "**https://example.test/?next=https://npmjs.com/package/zod**",
    "https://example.test/?next=[https://npmjs.com/package/zod]",
    "https://npmjs.com/search?q=[https://npmjs.com/package/zod]",
    "https://npmjs.com/package/ofocus?next=[https://npmjs.com/package/zod]",
    "`https://npmjs.com/package/ofocus?next=other|https://npmjs.com/package/zod`",
    "<https://example.test/?next=https://npmjs.com/package/zod>",
    "| Link |\n| --- |\n|https://example.test/?next=other\\|https://npmjs.com/package/zod|",
    "<https://example.test/?next=(https://npmjs.com/package/zod)>",
    "`https://example.test/?next=(https://npmjs.com/package/zod)`",
    '"https://example.test/?next=(https://npmjs.com/package/zod)"',
    "[the site](https://example.test/?next=(https://npmjs.com/package/zod))",
    "[https://example.test/?next=(https://npmjs.com/package/zod)]",
    "https://example.test/?next=(https://npmjs.com/package/zod)",
    "<https://npmjs.com/package/ofocus?next=(https://npmjs.com/package/zod)>",
    "`https://npmjs.com/package/ofocus?next=(https://npmjs.com/package/zod)`",
    "https://example.test/?next=<https://npmjs.com/package/zod>",
    "https://example.test/?next=%3Cp%3Ehttps://npmjs.com/package/zod%3C%2Fp%3E",
    '"https://example.test/?html=<p>https://npmjs.com/package/zod</p>"',
    "`https://example.test/?html=<p>https://npmjs.com/package/zod</p>`",
    "https://example.test/?next=(<p>https://npmjs.com/package/zod</p>)",
    "https://example.test/?next=<not-a-tag:https://npmjs.com/package/zod>",
  ])("does not promote foreign or nested URLs while reading Markdown boundaries: %s", async (prose) => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": prose }), env);
    expect(reportOk(report)).toBe(true);
    expect(report.unlisted).toEqual([]);
  });

  it.each([
    "**See https://example.test/?glob=*foo&next=https://npmjs.com/package/zod**",
    "**See https://example.test/?glob=**foo&next=https://npmjs.com/package/zod**",
    "*See https://example.test/#glob=*foo&next=https://npmjs.com/package/zod*",
    "~~See https://example.test/?glob=~foo&next=https://npmjs.com/package/zod~~",
    "**See https://example.test/?glob=★*foo&next=https://npmjs.com/package/zod**",
    "**See https://example.test/?glob=。*foo&next=https://npmjs.com/package/zod**",
    "_See https://example.test/?glob=_foo&next=https://npmjs.com/package/zod_",
    "**See https://example.test/?glob=\\*foo&next=https://npmjs.com/package/zod**",
    "HTTPS://example.test/?next=https://npmjs.com/package/zod",
    "HtTp://example.test/#next=https://npmjs.com/package/zod",
    "[site](HTTPS://example.test/?next=https://npmjs.com/package/zod)",
    "**See HTTPS://example.test/?glob=*foo&next=https://npmjs.com/package/zod**",
  ])("preserves a whole URI when its payload contains a non-closing delimiter or mixed-case scheme: %s", async (prose) => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": prose }), env);
    expect(reportOk(report)).toBe(true);
    expect(report.unlisted).toEqual([]);
  });

  it.each([
    "[client](HTTPS://www.npmjs.com/package/zod)",
    "hTtPs://npmjs.com/package/zod",
    "<HTTP://npmjs.com/package/zod>",
    "`HTTPS://www.npmjs.com/package/zod`",
    "**See HTTPS://npmjs.com/package/zod**",
    "***See https://npmjs.com/package/zod* is useful**",
    "**See https://example.test/?glob=*foo** and HTTPS://npmjs.com/package/zod",
    "**See https://example.test/?glob=*foo**[HTTPS://npmjs.com/package/zod]",
    "**See https://example.test/?glob=*foo**,then HTTPS://npmjs.com/package/zod",
  ])("finds independent package URLs across scheme casing and real closing emphasis: %s", async (prose) => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": prose }), env);
    expect(reportOk(report)).toBe(false);
    expect(report.unlisted).toEqual([{ kind: "npm", name: "zod", file: "b.md" }]);
  });

  it.each([
    "[client](https://npmjs.com/package/zod'other)",
    "[client](prefixhttps://npmjs.com/package/zod)",
    "[client](other'https://npmjs.com/package/zod)",
    "***See https://example.test/?q=a***b&next=https://npmjs.com/package/zod***",
    "**See https://example.test/?q=a**b&next=https://npmjs.com/package/zod**",
    '[client](https://npmjs.com/package/zod"other)',
    "[client](https://npmjs.com/package/zod`other)",
    "[client](https://npmjs.com/package/zod'other(extra))",
    "[client](https://npmjs.com/package/zod'other(extra(nested)))",
    "[client](https://npmjs.com/package/zod'other\\(extra\\))",
    "[client]( https://npmjs.com/package/zod'other)",
    "[client](https://example.test/?q='other&next=https://npmjs.com/package/zod)",
    '[client](https://example.test/?q="other&next=https://npmjs.com/package/zod)',
    "[client](https://example.test/?q=\\)&next=https://npmjs.com/package/zod)",
    "[client](https://example.test/?q=(one(two))&next=https://npmjs.com/package/zod)",
    "**[client](https://example.test/?q=a*b&next=https://npmjs.com/package/zod)**",
    "**See https://example.test/?q=a*b&next=https://npmjs.com/package/zod**",
    "*See https://example.test/?q=a**b&next=https://npmjs.com/package/zod*",
    "****See https://example.test/?q=a**b&next=https://npmjs.com/package/zod****",
    "**See https://example.test/?q=a****b&next=https://npmjs.com/package/zod**",
    "x**See https://example.test/?q=a*b&next=https://npmjs.com/package/zod**",
  ])("does not invent a package by splitting a literal destination or ineligible delimiter pair: %s", async (prose) => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": prose }), env);
    expect(reportOk(report)).toBe(true);
    expect(report.unlisted).toEqual([]);
  });

  it.each([
    '[client](https://npmjs.com/package/zod "client title")',
    "[client](https://npmjs.com/package/zod 'client title')",
    "[client](https://npmjs.com/package/zod (client title))",
    '[client]( https://npmjs.com/package/zod "client title")',
    '[client](<https://npmjs.com/package/zod> "client title")',
    "[client](https://npmjs.com/package/zod?next='other)",
    "[site](https://example.test/?q='other)[https://npmjs.com/package/zod]",
    "[site](https://example.test/?q=\\)&next=https://npmjs.com/package/lodash)[https://npmjs.com/package/zod]",
    "**See https://example.test/?q=a*b&next=https://npmjs.com/package/lodash** and https://npmjs.com/package/zod",
    "***See https://example.test/?q=a***b&next=https://npmjs.com/package/zod",
    "**See https://example.test/?q=a**b&next=https://npmjs.com/package/zod",
  ])("keeps independent package URLs and true destination/title or delimiter boundaries: %s", async (prose) => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": prose }), env);
    expect(reportOk(report)).toBe(false);
    expect(report.unlisted).toEqual([{ kind: "npm", name: "zod", file: "b.md" }]);
  });

  it.each([
    "prefixhttps://npmjs.com/package/zod",
    "PREFIXHTTPS://npmjs.com/package/zod",
    "custom+https://example.test/?next=https://npmjs.com/package/zod",
    "custom.https://example.test/#next=https://npmjs.com/package/zod",
    "custom-https://npmjs.com/package/ofocus?next=https://npmjs.com/package/zod",
    "other://example.test/?next=https://npmjs.com/package/zod",
    "**See custom+https://example.test/?q=a*b&next=https://npmjs.com/package/zod**",
  ])("does not extract an HTTP substring from one explicit unsupported scheme URI: %s", async (prose) => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": prose }), env);
    expect(reportOk(report)).toBe(true);
    expect(report.unlisted).toEqual([]);
  });

  it.each([
    "prefixhttps://npmjs.com/package/lodash then https://npmjs.com/package/zod",
    "[other://example.test/?next=https://npmjs.com/package/lodash][https://npmjs.com/package/zod]",
    "custom+https://example.test/?next=https://npmjs.com/package/lodash<br>https://npmjs.com/package/zod",
  ])("finds an independently bounded HTTP URI after an unsupported outer scheme: %s", async (prose) => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": prose }), env);
    expect(reportOk(report)).toBe(false);
    expect(report.unlisted).toEqual([{ kind: "npm", name: "zod", file: "b.md" }]);
  });

  it.each([
    "[one](relative)[two](https://npmjs.com/package/zod'other)",
    "[one](relative(nested))[two](https://npmjs.com/package/zod'other)",
    "[one](other://example.test/)[two](https://npmjs.com/package/zod'other)",
    "[one](https://example.test/)[two](https://npmjs.com/package/zod'other)",
    "[one](https://npmjs.com/package/ofocus)[two](https://npmjs.com/package/zod'other)",
    "[one](`relative`)[two](https://npmjs.com/package/zod'other)",
    '[one]("relative")[two](https://npmjs.com/package/zod"other)',
    "[one](<relative>)[two](https://npmjs.com/package/zod'other)",
    "[one](<https://example.test/>)[two](https://npmjs.com/package/zod'other)",
    "`https://example.test/`[two](https://npmjs.com/package/zod'other)",
  ])("preserves the complete current destination after an earlier link or literal: %s", async (prose) => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": prose }), env);
    expect(reportOk(report)).toBe(true);
    expect(report.unlisted).toEqual([]);
  });

  it.each([
    '[one](relative)[two](https://npmjs.com/package/zod "client title")',
    "[one](relative)[two](https://npmjs.com/package/lodash'other)[three](https://npmjs.com/package/zod)",
    "[one](relative)[two](https://example.test/?next=https://npmjs.com/package/lodash)[https://npmjs.com/package/zod]",
  ])("keeps valid independent destinations after earlier links: %s", async (prose) => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": prose }), env);
    expect(reportOk(report)).toBe(false);
    expect(report.unlisted).toEqual([{ kind: "npm", name: "zod", file: "b.md" }]);
  });

  it.each([
    { prose: "[client](https://www.npmjs.com/package/%7Aod)", name: "zod" },
    { prose: "https://npmjs.com/package/%7aod", name: "zod" },
    { prose: "<https://npmjs.com/package/%7Aod/>", name: "zod" },
    { prose: "`https://npmjs.com/package/%7Aod`", name: "zod" },
    { prose: "**https://npmjs.com/package/%7Aod**", name: "zod" },
    { prose: "[one](relative)[two](https://npmjs.com/package/%7Aod?activeTab=readme#readme)", name: "zod" },
    { prose: "[client](https://npmjs.com/package/%40unlisted%2Fclient)", name: "@unlisted/client" },
    { prose: "[client](https://npmjs.com/package/%40unlisted/client)", name: "@unlisted/client" },
    { prose: "[client](https://npmjs.com/package/@unlisted/%63lient)", name: "@unlisted/client" },
  ])("fails the decoded whole unlisted npm identity: $prose", async ({ prose, name }) => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": prose }), env);
    expect(reportOk(report)).toBe(false);
    expect(report.unlisted).toEqual([{ kind: "npm", name, file: "b.md" }]);
  });

  it.each([
    "[client](https://npmjs.com/package/%6Ffocus)",
    "[client](https://npmjs.com/package/%40macts%2Fcli)",
    "[client](https://npmjs.com/package/%40macts/cli)",
    "[client](https://npmjs.com/package/@macts/%63li)",
    "[framework](https://npmjs.com/package/%40liquideck%2Fcore)",
  ])("passes a listed or framework identity after one URL decoding step: %s", async (prose) => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": prose }), env);
    expect(reportOk(report)).toBe(true);
    expect(report.unlisted).toEqual([]);
  });

  it.each([
    "%", "%2", "%GG", "%C0%AF", "%ED%A0%80", "%257Aod", "%5Aod", "%7Aod%27other",
    "%7Aod%22other", "%7Aod%2Aother", "%7Aod%28other%29", "%7Aod%2Freadme", "%7Aod%2F",
    "%7Aod%3Fother", "%7Aod%23other", "%7Aod%20other", "%7Aod%00other", "%40scope%2Fbad%2Fextra",
  ])("rejects malformed escapes or a decoded identity outside the complete npm-name grammar: %s", async (identity) => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": `[client](https://npmjs.com/package/${identity})` }), env);
    expect(reportOk(report)).toBe(true);
    expect(report.unlisted).toEqual([]);
  });

  it.each([
    "[site](https://example.test/package/%7Aod)",
    "[search](https://npmjs.com/search?q=https://npmjs.com/package/%7Aod)",
    "[site](https://example.test/?next=https://npmjs.com/package/%7Aod)",
    "[client](https://npmjs.com/pack%61ge/%7Aod)",
  ])("does not decode foreign paths, route syntax or nested payloads into package-page routes: %s", async (prose) => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": prose }), env);
    expect(reportOk(report)).toBe(true);
    expect(report.unlisted).toEqual([]);
  });

  it.each([
    "> | Link |\n> | --- |\n> |https://npmjs.com/package/zod|",
    ">> | Link |\n>> | --- |\n>> |https://npmjs.com/package/zod|",
    "> > | Link |\n> > | --- |\n> > |https://npmjs.com/package/zod|",
    "   > | Link |\n   > | --- |\n   > |https://npmjs.com/package/zod|",
    ">    | Link |\n>    | --- |\n>    |https://npmjs.com/package/zod|",
    "> Link | Other\n> --- | ---\n> https://example.test/?next=https://npmjs.com/package/lodash|https://npmjs.com/package/zod",
    ">|https://npmjs.com/package/zod|",
  ])("finds complete package URLs in actual blockquoted table cells: %s", async (prose) => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": prose }), env);
    expect(reportOk(report)).toBe(false);
    expect(report.unlisted).toEqual([{ kind: "npm", name: "zod", file: "b.md" }]);
  });

  it.each([
    "```text\n> |https://npmjs.com/package/zod|\n```",
    "~~~text\n> |https://npmjs.com/package/zod|\n~~~",
    "\\> |https://npmjs.com/package/zod|",
    "    > |https://npmjs.com/package/zod|",
    "Text > |https://npmjs.com/package/zod|",
    "> \\|https://npmjs.com/package/zod|",
    "> https://example.test/?next=other|https://npmjs.com/package/zod",
    "> https://example.test/?next=>|https://npmjs.com/package/zod",
    "https://example.test/?next=>|https://npmjs.com/package/zod",
  ])("does not turn escaped/non-block quote prefixes or non-table URI payloads into cells: %s", async (prose) => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": prose }), env);
    expect(reportOk(report)).toBe(true);
    expect(report.unlisted).toEqual([]);
  });

  it.each([
    "[client]: https://npmjs.com/package/one.tool.",
    '[client]: https://npmjs.com/package/one.tool. "Client title"',
    "[client]: https://npmjs.com/package/one.tool. 'Client title'",
    "[client]: https://npmjs.com/package/one.tool. (Client title)",
    "[client]:\n  https://npmjs.com/package/one.tool.",
    "   [client]: https://npmjs.com/package/one.tool.",
    "# Clients\n\n[client]: https://npmjs.com/package/one.tool.",
    "[one]: relative\n[two]: https://npmjs.com/package/one.tool.",
    "> [client]: https://npmjs.com/package/one.tool.",
    "[client label]: https://npmjs.com/package/one.tool.",
    "[client\\]label]: https://npmjs.com/package/one.tool.",
    "[client]: <https://npmjs.com/package/one.tool.>",
  ])("reports the whole literal reference destination identity: %s", async (prose) => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": prose }), env);
    expect(reportOk(report)).toBe(false);
    expect(report.unlisted).toEqual([{ kind: "npm", name: "one.tool.", file: "b.md" }]);
  });

  it("accepts the exact listed reference identity rather than requiring a stripped-prefix route", async () => {
    const table = TABLE.replace("`ofocus`", "`one.tool.`");
    const report = await checkGuide(guide({ "a.md": table, "b.md": "[client]: https://npmjs.com/package/one.tool." }), {
      ...env,
      registry: registryWith({ "@macts/cli": found("0.2.0"), "one.tool.": found("0.7.0") }),
    });
    expect(reportOk(report)).toBe(true);
    expect(report.unlisted).toEqual([]);
  });

  it.each([
    "[client]: https://npmjs.com/package/zod'other",
    '[client]: https://npmjs.com/package/zod"other',
    "[client]: https://npmjs.com/package/zod**",
    "[client]: https://npmjs.com/package/zod(extra)",
    "[client]: https://npmjs.com/package/zod\\(extra\\)",
    "[client]: https://example.test/?next=https://npmjs.com/package/zod",
    "[client]: https://example.test/?next=(https://npmjs.com/package/zod)",
    "[client]: relative/https://npmjs.com/package/zod",
    "[client]: other://example.test/?next=https://npmjs.com/package/zod",
  ])("does not repair invalid reference identities or expose foreign/nested target payloads: %s", async (prose) => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": prose }), env);
    expect(reportOk(report)).toBe(true);
    expect(report.unlisted).toEqual([]);
  });

  it.each([
    "# [client]: https://npmjs.com/package/one.tool.",
    "Text [client]: https://npmjs.com/package/one.tool.",
    "\\[client]: https://npmjs.com/package/one.tool.",
    "    [client]: https://npmjs.com/package/one.tool.",
  ])("keeps bare-prose punctuation rules when the source is not a reference header: %s", async (prose) => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": prose }), env);
    expect(reportOk(report)).toBe(false);
    expect(report.unlisted).toEqual([{ kind: "npm", name: "one.tool", file: "b.md" }]);
  });

  it.each([
    "# _internal\n  https://npmjs.com/package/ofocus_",
    "## _internal\nhttps://npmjs.com/package/ofocus_",
    "_internal\n---\nhttps://npmjs.com/package/ofocus_",
    "_internal\n===\nhttps://npmjs.com/package/ofocus_",
    "_internal\n***\nhttps://npmjs.com/package/ofocus_",
    "- _internal\n- https://npmjs.com/package/ofocus_",
    "1. _internal\n2. https://npmjs.com/package/ofocus_",
    "- _internal\n  - https://npmjs.com/package/ofocus_",
    "_internal\n> https://npmjs.com/package/ofocus_",
    "> _internal\n> > https://npmjs.com/package/ofocus_",
    "_internal\n```text\nhttps://npmjs.com/package/ofocus_\n```",
    "```text\n_internal\n```\nhttps://npmjs.com/package/ofocus_",
    "~~~text\n_internal\n~~~\nhttps://npmjs.com/package/ofocus_",
    "# _internal\n    https://npmjs.com/package/ofocus_",
    "- # _internal\n  https://npmjs.com/package/ofocus_",
    "> # _internal\n> https://npmjs.com/package/ofocus_",
    "> ```text\n> _internal\n> ```\nhttps://npmjs.com/package/ofocus_",
    "- ```text\n  _internal\n  ```\nhttps://npmjs.com/package/ofocus_",
  ])("starts independent prose context at actual Markdown block boundaries: %s", async (prose) => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": prose }), env);
    expect(reportOk(report)).toBe(false);
    expect(report.unlisted).toEqual([{ kind: "npm", name: "ofocus_", file: "b.md" }]);
  });

  it.each([
    "_See\nhttps://npmjs.com/package/ofocus_",
    "_See\n  https://npmjs.com/package/ofocus_",
    "- _See\n  https://npmjs.com/package/ofocus_",
    "- _See\nhttps://npmjs.com/package/ofocus_",
    "1. _See\n   https://npmjs.com/package/ofocus_",
    "> _See\n> https://npmjs.com/package/ofocus_",
    "> _See\nhttps://npmjs.com/package/ofocus_",
    "_See\n2. https://npmjs.com/package/ofocus_",
    "#_See\nhttps://npmjs.com/package/ofocus_",
    "\\# _See\nhttps://npmjs.com/package/ofocus_",
    "_See\n\\> https://npmjs.com/package/ofocus_",
    "_See\nhttps://npmjs.com/package/ofocus_\n---",
  ])("preserves emphasis across ordinary soft lines and valid lazy container continuations: %s", async (prose) => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": prose }), env);
    expect(reportOk(report)).toBe(true);
    expect(report.unlisted).toEqual([]);
  });

  it.each([
    "<div>_internal\n  https://npmjs.com/package/ofocus_\n</div>",
    "<pre>_internal\nhttps://npmjs.com/package/ofocus_\n</pre>",
    "<script>_internal\nhttps://npmjs.com/package/ofocus_\n</script>",
    "<span>\n_internal\nhttps://npmjs.com/package/ofocus_\n</span>",
    "<!-- _internal\nhttps://npmjs.com/package/ofocus_\n-->",
    "<div>_internal\n</div>\nhttps://npmjs.com/package/ofocus_",
    '<div data-next="https://example.test/?next=https://npmjs.com/package/lodash">_internal\nhttps://npmjs.com/package/ofocus_\n</div>',
  ])("does not interpret emphasis inside source-defined raw HTML blocks: %s", async (prose) => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": prose }), env);
    expect(reportOk(report)).toBe(false);
    expect(report.unlisted).toEqual([{ kind: "npm", name: "ofocus_", file: "b.md" }]);
  });

  it.each([
    "<span>_See https://npmjs.com/package/ofocus_</span>",
    "Text <span>_See\nhttps://npmjs.com/package/ofocus_</span>",
    "\\<div>_See\nhttps://npmjs.com/package/ofocus_",
    "<div>_internal\n</div>\n\n_See\nhttps://npmjs.com/package/ofocus_",
  ])("retains ordinary inline HTML/prose and resets after a raw HTML block: %s", async (prose) => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": prose }), env);
    expect(reportOk(report)).toBe(true);
    expect(report.unlisted).toEqual([]);
  });

  it.each([
    { prose: "[client](https://npmjs.com/package/one\\_tool)", name: "one_tool" },
    { prose: "[client]: https://npmjs.com/package/one\\_tool", name: "one_tool" },
    { prose: "[client](<https://npmjs.com/package/one\\_tool>)", name: "one_tool" },
    { prose: "[client]: <https://npmjs.com/package/one\\_tool>", name: "one_tool" },
    { prose: "[client](https://npmjs.com/package/one\\.tool)", name: "one.tool" },
    { prose: "[client](https://npmjs.com/package/one\\-tool)", name: "one-tool" },
    { prose: "[client](https://npmjs.com/package/\\@unlisted\\/client)", name: "@unlisted/client" },
    { prose: "[client](https\\://npmjs.com/package/one_tool)", name: "one_tool" },
    { prose: "[client](https:\\/\\/npmjs.com/package/one_tool)", name: "one_tool" },
    { prose: "[client]: https\\:\\/\\/npmjs.com/package/one_tool", name: "one_tool" },
    { prose: "[client](https://npmjs.com/package/one\\%5Ftool)", name: "one_tool" },
  ])("decodes Markdown punctuation escapes once in the whole explicit destination: $prose", async ({ prose, name }) => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": prose }), env);
    expect(reportOk(report)).toBe(false);
    expect(report.unlisted).toEqual([{ kind: "npm", name, file: "b.md" }]);
  });

  it.each([
    "`https://npmjs.com/package/one\\_tool`",
    "<https://npmjs.com/package/one\\_tool>",
    '"https://npmjs.com/package/one\\_tool"',
    "```text\n[client](https://npmjs.com/package/one\\_tool)\n```",
    "~~~text\n[client](https://npmjs.com/package/one\\_tool)\n~~~",
    '<div>\n<a href="https://npmjs.com/package/one\\_tool">tool</a>\n</div>',
    "[client](https://npmjs.com/package/one\\\\_tool)",
    "[client](https://npmjs.com/package/one\\otool)",
    "[client](https://npmjs.com/package/one%255Ftool)",
    "[client](https://npmjs.com/package/zod\\'other)",
    "[client](https://example.test/?x=one\\_tool&next=https://npmjs.com/package/zod)",
    "[client]: https://example.test/?x=one\\_tool&next=https://npmjs.com/package/zod",
  ])("keeps code/autolink literals, non-punctuation escapes and foreign payloads outside destination decoding: %s", async (prose) => {
    const report = await checkGuide(guide({ "a.md": TABLE, "b.md": prose }), env);
    expect(reportOk(report)).toBe(true);
    expect(report.unlisted).toEqual([]);
  });

  it("passes an explicitly linked unscoped npm package when its route row resolves", async () => {
    const table = TABLE.replace("| hand-written |", "| client | npm | `zod` | 4.0.0 | runtime |\n| hand-written |");
    const report = await checkGuide(guide({ "a.md": table, "b.md": "Use [the client](https://npmjs.com/package/zod)." }), {
      ...env,
      registry: registryWith({ "@macts/cli": found("0.2.0"), ofocus: found("0.7.0"), zod: found("4.0.0") }),
    });
    expect(reportOk(report)).toBe(true);
    expect(report.unlisted).toEqual([]);
    expect(report.verdicts.map((verdict) => ({ name: verdict.row.name, status: verdict.status }))).toContainEqual({ name: "zod", status: "ok" });
  });

  it("fails on a malformed row and names the file and the problem", async () => {
    const report = await checkGuide(guide({ "a.md": TABLE.replace("| 0.7.0 |", "| soon |") }), env);
    expect(reportOk(report)).toBe(false);
    expect(formatReport(report)[0]).toContain("a.md: malformed route row (At least must be a version like 0.2.0");
  });

  it("still passes, with skips printed, when the registry is unreachable", async () => {
    const offline = { ...env, registry: () => Promise.resolve({ status: "unreachable", reason: "ENOTFOUND" } as const) };
    const report = await checkGuide(guide({ "a.md": TABLE }), offline);
    expect(reportOk(report)).toBe(true);
    expect(formatReport(report).filter((line) => line.includes("skipped"))).toHaveLength(2);
  });
});

describe("npmRegistryLookup", () => {
  const response = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status });

  it("reads versions and the latest tag from a packument", async () => {
    const lookup = npmRegistryLookup(() =>
      Promise.resolve(response(200, { versions: { "0.1.0": {}, "0.2.0": {} }, "dist-tags": { latest: "0.2.0" } })),
    );
    expect(await lookup("@macts/cli")).toEqual({ status: "found", versions: ["0.1.0", "0.2.0"], latest: "0.2.0" });
  });

  it("encodes a scoped name in the URL", async () => {
    let requested = "";
    const lookup = npmRegistryLookup((input) => {
      requested = input instanceof URL ? input.href : typeof input === "string" ? input : input.url;
      return Promise.resolve(response(404, {}));
    });
    await lookup("@macts/cli");
    expect(requested).toBe("https://registry.npmjs.org/@macts%2Fcli");
  });

  it("reports a 404 as missing and a thrown fetch as unreachable", async () => {
    expect(await npmRegistryLookup(() => Promise.resolve(response(404, {})))("nope")).toEqual({ status: "missing" });
    expect(await npmRegistryLookup(() => Promise.reject(new Error("fetch failed")))("nope")).toEqual({
      status: "unreachable",
      reason: "fetch failed",
    });
  });

  it("reports a server error and a malformed body as unreachable, never as found", async () => {
    expect(await npmRegistryLookup(() => Promise.resolve(response(503, {})))("x")).toEqual({ status: "unreachable", reason: "HTTP 503" });
    expect(readRegistryDocument({ nope: true })).toEqual({ status: "unreachable", reason: "response has no versions" });
    expect(readRegistryDocument("text")).toEqual({ status: "unreachable", reason: "response is not a registry document" });
  });
});

describe("the real guide", () => {
  it("parses, lists every route its prose names, and states the versions the entry was written against", async () => {
    const files = await readGuide(GUIDE_DIR);
    expect([...files.keys()]).toContain("omnifocus.md");
    const { rows, malformed } = parseRouteTables(files);
    expect(malformed).toEqual([]);
    expect(findUnlistedMentions(rows, findMentions(files))).toEqual([]);
    const atLeast = Object.fromEntries(rows.map((row) => [row.name, row.atLeast]));
    expect(atLeast).toMatchObject({
      "@macts/cli": "0.2.0",
      "@macts/omnifocus": "0.2.0",
      "@macts/sdk": "0.2.0",
      "@ofocus/sdk": "0.8.0",
      ofocus: "0.7.0",
      osascript: undefined,
    });
  });
});

describe("the exact-name secret upgrade instructions", () => {
  // Only the guide is checked: versioning consumes the pending release note.
  it("makes legacy cleanup conditional on every consumer switching", async () => {
    const instructions = await readFile(join(ROOT, "deck-kit/integrations/README.md"), "utf8");
    const cleanup = instructions.split(/\n\s*\n/)
      .find((paragraph) => /delete (?:an|the) old files?\b/i.test(paragraph))?.replace(/\s+/g, " ");

    // The same legacy file can still supply a different installed project or an older worker after a refused push.
    expect(cleanup).toEqual(expect.stringMatching(/^Delete an old file only after confirming every consumer\b/i));
    expect(cleanup).toMatch(/all projects that share the store/i);
    expect(cleanup).toMatch(/successful push acknowledgement/i);
    expect(cleanup).toMatch(/Keep the old file if [^.]*\brefused\b[^.]*\bunacknowledged\b/i);
  });
});
