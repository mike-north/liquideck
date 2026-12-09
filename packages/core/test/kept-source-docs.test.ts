/**
 * The documentation a deck's author reads about what lasts. A feed's `keep`
 * and a kept source both "keep", and only one survives a restart, so the
 * doc comment on each says which one survives what: a replug, a push, a
 * plugin restart and a reinstall. Kept data is keyed by the profile name,
 * so a renamed profile starts from `initial`, and the doc comment says so.
 * Comments are read as an editor shows them, through the TypeScript
 * compiler.
 *
 * @see ../../../docs/research/kept-sources.md §1 (the name's cost) and §3 (what survives what)
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const entry = fileURLToPath(new URL("../src/index.ts", import.meta.url));

const program = ts.createProgram([entry], { strict: true, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext, target: ts.ScriptTarget.ES2024, jsx: ts.JsxEmit.ReactJSX, jsxImportSource: "@liquideck/core", noEmit: true });
const checker = program.getTypeChecker();
const source = program.getSourceFile(entry);
if (source === undefined) throw new Error(`Cannot read ${entry}`);
const moduleSymbol = checker.getSymbolAtLocation(source);
if (moduleSymbol === undefined) throw new Error("The entry has no module symbol.");
const exported = new Map(checker.getExportsOfModule(moduleSymbol).map((symbol) => [symbol.name, symbol]));

/** The patch comment as written, so the documented as-built sketch cannot drift. */
function patchComment(text: string): string {
  const declaration = text.indexOf("export interface KeptSource<Data> extends Source<Data> {");
  const comment = text.indexOf("  /**", declaration);
  const patch = text.indexOf("  patch(", comment);
  if (declaration < 0 || comment < 0 || patch < 0) throw new Error("KeptSource.patch and its doc comment must be present.");
  return text.slice(comment, patch);
}

it("keeps the research patch sketch's as-built TSDoc identical to its declaration", () => {
  const built = readFileSync(new URL("../src/types.ts", import.meta.url), "utf8");
  const research = readFileSync(new URL("../../../docs/research/kept-sources.md", import.meta.url), "utf8");
  expect(patchComment(research)).toBe(patchComment(built));
});

/** The doc comment's text on an export, or on one of its members, with line breaks folded to spaces. */
function doc(name: string, member?: string): string {
  let symbol = exported.get(name);
  if (symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0) symbol = checker.getAliasedSymbol(symbol);
  if (symbol !== undefined && member !== undefined) symbol = symbol.members?.get(ts.escapeLeadingUnderscores(member));
  if (symbol === undefined) throw new Error(`No export ${name}${member === undefined ? "" : `.${member}`}`);
  return ts.displayPartsToString(symbol.getDocumentationComment(checker)).replaceAll(/\s+/g, " ");
}

describe("what survives what, in the doc comments (design §1's cost, §3's table)", () => {
  it("says a feed's kept events survive a replug only, and points to a kept source", () => {
    expect(doc("Feed")).toContain("a replug keeps them, but a push, a plugin restart or a reinstall loses them");
    expect(doc("Feed")).toContain("{@link KeptSource}");
    expect(doc("FeedSpec", "keep")).toContain("they survive a replug, and are lost at a push, a plugin restart and a reinstall");
    expect(doc("FeedSpec", "keep")).toContain("a kept source (`defineKeptSource`), which survives a replug, a push, a restart and a reinstall");
  });

  it("says a kept source survives a replug, a restart, a push and a reinstall, unlike a feed's kept events", () => {
    expect(doc("KeptSource")).toContain("it survives a replug, a plugin restart, a push and a reinstall, unlike a {@link Feed}'s kept events, which a push, a restart or a reinstall loses");
    expect(doc("defineKeptSource")).toContain("it survives a replug, a plugin restart, a push and a reinstall");
  });
});

describe("a push hands kept data over (design §3, as built)", () => {
  it("says a push shows loading briefly, and a press waits for the data", () => {
    expect(doc("KeptSource")).toContain("so a push shows loading briefly: keys that read the kept source show no value yet, and a press that changes it waits until it has loaded");
  });
});

describe("kept data is keyed by the profile name (design §3)", () => {
  it("says so in the doc comment, with the path, and that a renamed profile starts from initial", () => {
    expect(doc("KeptSource")).toContain("`~/.local/state/liquideck-kept/<profile name>/<file name>.json`");
    expect(doc("KeptSource")).toContain("`Focus` in `_focus.json` and `micLevel` in `mic_level.json`");
    expect(doc("KeptStore")).toContain("`Focus` is kept in `_focus.json`");
    expect(doc("KeptSourceSpec", "shape")).toContain("`<file name>.set-aside.json`");
    expect(doc("KeptSource")).toContain("The folder is keyed by the deck's profile name, so a renamed profile starts again from `initial`");
  });
});

describe("what a kept read or write rejects with, and what a write waits behind (kept-source reads and writes)", () => {
  const clash = "an Error for a kept source whose name another source or feed of the deck already has";

  it("says the set-aside name is unencoded in the live world and encoded by the plugin", () => {
    expect(doc("KeptStore")).toContain("under the name with `.set-aside` after it");
    expect(doc("KeptStore")).toContain("`Focus`'s is kept in `_focus.set-aside.json`");
  });

  it("says a name clash is an Error on every read or write, and a non-kept source a TypeError, in read, write and a fetch's read", () => {
    expect(doc("RunContext", "read")).toContain(`Rejects with a TypeError for a source that is not a kept source, and with ${clash}, on every read or write of it`);
    expect(doc("RunContext", "write")).toContain("with a TypeError, for a source that is not a kept source, and, with an Error, for a kept source whose name another source or feed of the deck already has, on every read or write of it");
    expect(doc("FetchContext", "read")).toContain(`Rejects with a TypeError for a source that is not a kept source, and with ${clash}`);
  });

  it("says a write also waits behind an earlier write to the same kept source that is still held", () => {
    expect(doc("RunContext", "write")).toContain("or while an earlier write to the same kept source is still held");
  });
});
