/**
 * End-to-end documentation contracts: real Extractor models go through the
 * repository's docs command, and links are checked against symbol content.
 * Filenames are deliberately discovered from links rather than prescribed.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { Extractor, ExtractorConfig } from "@microsoft/api-extractor";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { TemporaryDirectories } from "../vitest/temp-dirs.ts";

/** Roots made by this test file and removed at teardown. */
const temporary = new TemporaryDirectories();
afterAll(async () => { await temporary.removeAll(); });

/** The checked-in docs command is the consumer boundary for every generation. */
const root = resolve(import.meta.dirname, "../..");
/** Output and fixture inputs remain available for the duration of this test file. */
const receipts = temporary.makeSync(join(root, "temp/docs-test-"));
/** Manifest fields consumed by the test; the command itself stays owned by package.json. */
const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { scripts: { "build:docs": string } };
/** Generated pages, indexed by their actual on-disk filename. */
type Pages = ReadonlyMap<string, string>;

/** Run the actual command in an isolated checkout-shaped directory, retaining diagnostics. */
function generate(folder: string): Pages {
  const output = execFileSync("sh", ["-c", manifest.scripts["build:docs"]], { cwd: folder, encoding: "utf8" });
  writeFileSync(join(folder, "generation.log"), output);
  expect(output).not.toMatch(/warning|unable to resolve/i);
  const docs = join(folder, "docs/api");
  return new Map(readdirSync(docs).sort().map((file) => [file, readFileSync(join(docs, file), "utf8")]));
}

/** Give the command its normal relative script path without copying implementation code. */
function workspace(name: string): string {
  const folder = join(receipts, name);
  mkdirSync(join(folder, "temp/api"), { recursive: true });
  symlinkSync(join(root, "scripts"), join(folder, "scripts"));
  return folder;
}

/** Find a unique rendered link by its exact label and return the destination's content. */
function destination(pages: Pages, source: string, label: string): { filename: string; content: string } {
  const targets = [...source.matchAll(/\[([^\]]+)\]\(\.\/([^)#]+)(?:#[^)]*)?\)/g)]
    .filter((match) => match[1] === label).map((match) => match[2]);
  expect(new Set(targets).size, `unique destination for ${label}`).toBe(1);
  const filename = targets[0];
  if (filename === undefined) { throw new Error(`Missing link for ${label}`); }
  const content = pages.get(filename);
  if (content === undefined) { throw new Error(`Missing destination ${filename}`); }
  return { filename, content };
}

/** Every emitted local Markdown link must resolve on a case-sensitive lookup too. */
function assertLocalLinks(pages: Pages): void {
  for (const [file, content] of pages) {
    for (const match of content.matchAll(/\]\(\.\/([^)#]+)(?:#[^)]*)?\)/g)) {
      expect(pages.has(match[1] ?? ""), `${file} -> ${match[1] ?? "missing"}`).toBe(true);
    }
  }
  const folded = [...pages.keys()].map((file) => file.toLowerCase());
  expect(new Set(folded).size).toBe(pages.size);
}

/** Assert symbol identity at every incoming reference, including its own breadcrumb. */
function assertIncoming(pages: Pages, label: string, heading: string): void {
  let count = 0;
  for (const content of pages.values()) {
    if (content.includes(`[${label}](./`)) {
      expect(destination(pages, content, label).content).toContain(heading);
      count++;
    }
  }
  expect(count).toBeGreaterThan(0);
}

/** Same-kind collision examples whose distinct content and references are specified below. */
const caseFixtureDeclarations = `
/**
 * Links to {@link case-fixture#pulse}, {@link case-fixture#Pulse}, {@link case-fixture#PULSE},
 * {@link case-fixture#echo}, {@link case-fixture#Echo}, and {@link case-fixture#ECHO}.
 * Also {@link case-fixture#signal} and {@link case-fixture#Signal},
 * {@link case-fixture#Pulse | chosen function}, and {@link case-fixture#Echo | chosen interface}.
 * @packageDocumentation
 */
/** Lower pulse returns its own shape. {@link echo} @public */
export declare function pulse(value: echo): echo;
/** Title pulse returns its own shape. {@link Echo} @public */
export declare function Pulse(value: Echo): Echo;
/** Upper pulse returns its own shape. {@link ECHO} @public */
export declare function PULSE(value: ECHO): ECHO;
/** Lower shape. {@link pulse} @public */
export interface echo { /** Lower identity. */ lower: 'lower'; }
/** Title shape. {@link Pulse} @public */
export interface Echo { /** Title identity. */ title: 'title'; }
/** Upper shape. {@link PULSE} @public */
export interface ECHO { /** Upper identity. */ upper: 'upper'; }
/** Lower pair. {@link Signal} @public */
export declare function signal(): 'lower-pair';
/** Title pair. {@link signal} @public */
export declare function Signal(): 'title-pair';
/** An unaffected export. @public */
export declare function stable(): void;
`;

/** Extract genuine models from declarations so every proving fixture exercises the installed tools. */
function extractFixture(folder: string, declarations: string = caseFixtureDeclarations): void {
  writeFileSync(join(folder, "package.json"), JSON.stringify({ name: "case-fixture", version: "0.0.0" }));
  writeFileSync(join(folder, "tsconfig.json"), JSON.stringify({ compilerOptions: { target: "ES2024", types: [], strict: true, exactOptionalPropertyTypes: true, noEmitOnError: true }, files: ["index.d.ts"] }));
  writeFileSync(join(folder, "index.d.ts"), declarations);
  const config = ExtractorConfig.prepare({
    configObject: {
      projectFolder: folder, mainEntryPointFilePath: "<projectFolder>/index.d.ts",
      compiler: { tsconfigFilePath: "<projectFolder>/tsconfig.json" },
      apiReport: { enabled: false }, docModel: { enabled: true, apiJsonFilePath: "<projectFolder>/temp/api/case-fixture.api.json" },
      dtsRollup: { enabled: false }, tsdocMetadata: { enabled: false },
    },
    configObjectFullPath: join(folder, "api-extractor.json"), packageJsonFullPath: join(folder, "package.json"),
  });
  const result = Extractor.invoke(config, { localBuild: true });
  expect(result.succeeded).toBe(true);
  expect(result.warningCount).toBe(0);
}

/** One generated long case-only export set, with the generation's inputs retained for inspection. */
interface LongCase {
  readonly folder: string;
  readonly lowerName: string;
  readonly titleName: string;
  readonly pages: Pages;
  /** A second fresh generation of the same input, which must be identical. */
  readonly again: Pages;
}

/** Generate a case-only export pair of the given name length with the installed tools, once. */
function generateLongCase(length: number): LongCase {
const folder = workspace(`long-case-${length.toString()}`);
  const lowerName = "a".repeat(length);
  const titleName = `A${"a".repeat(length - 1)}`;
  extractFixture(folder, `
/**
 * {@link case-fixture#${lowerName} | lower function} and
 * {@link case-fixture#${titleName} | title function}.
 * @packageDocumentation
 */
/** Lower spelling. {@link ${titleName} | title sibling} @public */
export declare function ${lowerName}(): 'lower';
/** Title spelling. {@link ${lowerName} | lower sibling} @public */
export declare function ${titleName}(): 'title';
`);
  // This control establishes that the input fits the installed generator's
  // filesystem boundary before disambiguation; its overwritten page is not
  // accepted as the desired result. Preserve both generations for inspection.
  const originalOutput = execFileSync(join(root, "node_modules/.bin/api-documenter"), [
    "markdown", "--input-folder", "temp/api", "--output-folder", "docs/original",
  ], { cwd: folder, encoding: "utf8" });
  writeFileSync(join(folder, "original-generation.log"), originalOutput);
  expect(originalOutput).not.toMatch(/warning|unable to resolve/i);
  expect(readdirSync(join(folder, "docs/original")).length).toBeGreaterThan(2);
  const pages = generate(folder);
  return { folder, lowerName, titleName, pages, again: generate(folder) };
}

/** Export-name lengths around the filesystem name limit that must stay distinct when only case differs. */
const LONG_LENGTHS = [90, 180, 230];

describe("real API documentation", () => {
  let actual: Pages;
  let fixture: Pages;
  let realFolder: string;
  let fixtureFolder: string;
  beforeAll(() => {
    realFolder = workspace("real");
    for (const file of readdirSync(join(root, "temp/api"))) {
      if (file.endsWith(".api.json")) { writeFileSync(join(realFolder, "temp/api", file), readFileSync(join(root, "temp/api", file))); }
    }
    fixtureFolder = workspace("fixture");
    extractFixture(fixtureFolder);
    actual = generate(realFolder);
    fixture = generate(fixtureFolder);
  }, 60_000);

  it("gives the real function and interface separate pages with their own declarations and intent", () => {
    const overview = actual.get("stream-deck-app.md") ?? "";
    const fn = destination(actual, overview, "profileLayout(deck)");
    const shape = destination(actual, overview, "ProfileLayout");
    expect(fn.filename.toLowerCase()).not.toBe(shape.filename.toLowerCase());
    expect(fn.content).toContain("## profileLayout() function");
    expect(fn.content).toContain("export declare function profileLayout");
    expect(fn.content).toContain("Lay out a deck's profile: one page per deck page");
    expect(destination(actual, fn.content, "ProfileLayout").content).toContain("## ProfileLayout interface");
    expect(shape.content).toContain("## ProfileLayout interface");
    expect(shape.content).toContain("export interface ProfileLayout");
    expect(shape.content).toContain("A deck's profile");
  });

  it("routes real overview, aggregate, member, type and cross references to the intended identity", () => {
    for (const file of ["index.md", "stream-deck-app.md"]) {
      expect(destination(actual, actual.get(file) ?? "", "profileLayout()").content).toContain("## profileLayout() function");
    }
    assertIncoming(actual, "profileLayout()", "## profileLayout() function");
    assertIncoming(actual, "profileLayout", "## profileLayout() function");
    assertIncoming(actual, "profileLayout(deck)", "## profileLayout() function");
    assertIncoming(actual, "ProfileLayout", "## ProfileLayout interface");
    assertLocalLinks(actual);
  });

  it("publishes the host's hand-over sequence in the interface remarks", () => {
    const page = destination(actual, actual.get("core.md") ?? "", "Handover");
    const remarks = /## Remarks\r?\n([\s\S]*?)(?=\r?\n## |$)/u.exec(page.content)?.[1] ?? "";
    const steps = [...remarks.matchAll(/^\d+\. ([^.]+)\./gmu)].map(match => match[1]);
    expect(steps).toEqual([
      "Prepare the successor", "Retire the outgoing deck", "Commit the successor",
      "Drain and release", "Hand over kept data", "Handle failures",
    ]);
    const summary = page.content.split("**Signature:**")[0] ?? "";
    expect(summary).not.toContain("Prepare the successor");
  });

  it("runs the published examples for one push", () => {
    /** Run the text readers see in the generated API reference. */
    function publishedExample(label: "Handover" | "KeptReceipt"): string {
      const page = destination(actual, actual.get("core.md") ?? "", label);
      const code = /## Example[\s\S]*?```ts\r?\n([\s\S]*?)```/u.exec(page.content)?.[1];
      if (code === undefined) throw new Error(`The ${label} reference needs a runnable example.`);
      return code;
    }
    const handoverExample = publishedExample("Handover");
    const receiptExample = publishedExample("KeptReceipt");
    const script = join(realFolder, "handover-example.mts");
    // Use host operations that record when the outgoing files can be sampled
    // and when the successor is allowed to read them.
    writeFileSync(script, `
const events = [];
const outgoing = {
  stop() { events.push("stop A"); },
  handover: {
    retire() { events.push("retire A"); return "A history"; },
    get retirement() { events.push("sample A"); return { receipt: "A receipt" }; },
  },
};
const successor = {
  handover: {
    commit(history) { events.push(["commit B", history]); },
    receiveKeptReceipt(receipt) { events.push(["deliver to B", receipt]); },
    invalidateKeptReceipt() { events.push("invalidate B kept evidence"); },
  },
};
function stopForwardingInput() { events.push("stop forwarding to A"); }
async function waitForRetirement() { await Promise.resolve(); events.push("wait for A"); }
async function runHandover(confirmed, confirmLater = false) {
  let onConfirmed;
  async function waitForFileRelease() {
    await Promise.resolve();
    events.push(confirmed ? "A released files" : "wait for release expired");
    return confirmed;
  }
  function allowKeptReads(deck, protectedReads) {
    if (deck !== successor) throw new Error("opened kept reads on the wrong deck");
    events.push("open B ordinary reads");
    if (protectedReads) allowProtectedReads(deck);
  }
  function onFileReleaseOrTermination(deck, afterConfirmation) {
    if (deck !== outgoing) throw new Error("tracked the wrong writer");
    onConfirmed = afterConfirmation;
  }
  function allowProtectedReads(deck) {
    if (deck !== successor) throw new Error("opened protected reads on the wrong deck");
    events.push("open B protected reads");
  }
  ${handoverExample}
  if (confirmLater) {
    events.push("A released files late");
    onConfirmed?.();
  }
  return events.splice(0);
}

function sendReceipt(releaseConfirmed) {
  ${receiptExample}
  return events.splice(0);
}
console.log(JSON.stringify({
  handoverConfirmed: await runHandover(true),
  handoverUnconfirmed: await runHandover(false),
  handoverConfirmedLate: await runHandover(false, true),
  confirmed: sendReceipt(true),
  unconfirmed: sendReceipt(false),
}));
`);
    const observed = execFileSync(process.execPath, [script], { encoding: "utf8" });
    expect(JSON.parse(observed)).toEqual({
      handoverConfirmed: [
        "stop forwarding to A", "retire A", ["commit B", "A history"], "wait for A",
        "stop A", "A released files", "sample A", ["deliver to B", "A receipt"],
        "open B ordinary reads", "open B protected reads",
      ],
      handoverUnconfirmed: [
        "stop forwarding to A", "retire A", ["commit B", "A history"], "wait for A",
        "stop A", "wait for release expired", ["deliver to B", "unknown"], "open B ordinary reads",
      ],
      handoverConfirmedLate: [
        "stop forwarding to A", "retire A", ["commit B", "A history"], "wait for A",
        "stop A", "wait for release expired", ["deliver to B", "unknown"], "open B ordinary reads",
        "A released files late", "invalidate B kept evidence", "open B protected reads",
      ],
      confirmed: ["sample A", ["deliver to B", "A receipt"]],
      unconfirmed: [["deliver to B", "unknown"]],
    });
  });

  it("preserves all same-kind case triples, their distinct content and every incoming link", () => {
    const overview = fixture.get("case-fixture.md") ?? "";
    const filenames: string[] = [];
    for (const { name, shapeName, field } of [
      { name: "pulse", shapeName: "echo", field: "lower" },
      { name: "Pulse", shapeName: "Echo", field: "title" },
      { name: "PULSE", shapeName: "ECHO", field: "upper" },
    ]) {
      const page = destination(fixture, overview, `${name}(value)`);
      expect(page.content).toContain(`## ${name}() function`);
      expect(page.content).toContain(`export declare function ${name}(`);
      filenames.push(page.filename.toLowerCase());
      assertIncoming(fixture, `${name}()`, `## ${name}() function`);
      assertIncoming(fixture, `${name}(value)`, `## ${name}() function`);
      assertIncoming(fixture, name, `## ${name}() function`);
      const shape = destination(fixture, page.content, shapeName);
      expect(shape.content).toContain(`## ${shapeName} interface`);
      expect(shape.content).toContain(`'${field}'`);
      filenames.push(shape.filename.toLowerCase());
      assertIncoming(fixture, shapeName, `## ${shapeName} interface`);
    }
    expect(new Set(filenames).size).toBe(6);
    expect(destination(fixture, overview, "chosen function").content).toContain("## Pulse() function");
    expect(destination(fixture, overview, "chosen interface").content).toContain("## Echo interface");
    expect(fixture.get("case-fixture.stable.md")).toContain("## stable() function");
    assertLocalLinks(fixture);
  });

  it("separates an additional same-kind pair with its own return content", () => {
    const overview = fixture.get("case-fixture.md") ?? "";
    const lower = destination(fixture, overview, "signal()");
    const title = destination(fixture, overview, "Signal()");
    expect(lower.filename.toLowerCase()).not.toBe(title.filename.toLowerCase());
    expect(lower.content).toContain("export declare function signal(): 'lower-pair'");
    expect(title.content).toContain("export declare function Signal(): 'title-pair'");
    assertIncoming(fixture, "signal()", "## signal() function");
    assertIncoming(fixture, "Signal()", "## Signal() function");
  });

  it("keeps an unaffected page byte-identical to the installed unwrapped generator", () => {
    const control = workspace("unwrapped");
    writeFileSync(join(control, "temp/api/case-fixture.api.json"), readFileSync(join(fixtureFolder, "temp/api/case-fixture.api.json")));
    const output = execFileSync(join(root, "node_modules/.bin/api-documenter"), [
      "markdown", "--input-folder", "temp/api", "--output-folder", "docs/api",
    ], { cwd: control, encoding: "utf8" });
    writeFileSync(join(control, "generation.log"), output);
    expect(output).not.toMatch(/warning|unable to resolve/i);
    expect(readFileSync(join(control, "docs/api/case-fixture.stable.md"), "utf8")).toBe(fixture.get("case-fixture.stable.md"));
  });

  // Each case runs the extractor and the generator several times, so it is
  // generated once in its own setup and the test asserts over finished output.
  describe.each(LONG_LENGTHS)("valid %i-character case-only exports", (length) => {
    let generated: LongCase;
    beforeAll(() => { generated = generateLongCase(length); }, 60_000);

    it("retains distinct, deterministic pages", () => {
      const { lowerName, titleName, pages, again } = generated;
      const overview = pages.get("case-fixture.md") ?? "";
      const lower = destination(pages, overview, "lower function");
      const title = destination(pages, overview, "title function");
      expect(lower.filename.toLowerCase()).not.toBe(title.filename.toLowerCase());
      expect(lower.content).toContain(`## ${lowerName}() function`);
      expect(lower.content).toContain(`export declare function ${lowerName}(): 'lower'`);
      expect(title.content).toContain(`## ${titleName}() function`);
      expect(title.content).toContain(`export declare function ${titleName}(): 'title'`);
      for (const source of [overview, pages.get("index.md") ?? "", title.content]) {
        const label = source === title.content ? "lower sibling" : "lower function";
        expect(destination(pages, source, label).content).toBe(lower.content);
      }
      expect(destination(pages, lower.content, "title sibling").content).toBe(title.content);
      expect(destination(pages, pages.get("index.md") ?? "", "title function").content).toBe(title.content);
      assertIncoming(pages, lowerName, `## ${lowerName}() function`);
      assertIncoming(pages, `${lowerName}()`, `## ${lowerName}() function`);
      assertIncoming(pages, titleName, `## ${titleName}() function`);
      assertIncoming(pages, `${titleName}()`, `## ${titleName}() function`);
      assertLocalLinks(pages);
      for (const file of pages.keys()) { expect(Buffer.byteLength(file, "utf8")).toBeLessThanOrEqual(255); }
      expect(again).toEqual(pages);
    });
  });

  it("repeats exactly the same filenames, content and links on fresh generation", () => {
    expect(generate(realFolder)).toEqual(actual);
    expect(generate(fixtureFolder)).toEqual(fixture);
  });
});
