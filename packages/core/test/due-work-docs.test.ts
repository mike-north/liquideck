/**
 * The documentation a deck's author reads about due work. The doc comments
 * must say that late work is performed late and logged, that a jump of the
 * clock performs passed work at the end of the move, that a kept source's
 * due work is found only when a control reads that kept source (and that a
 * deck's own restart test shows the mistake), and that a failure is tried
 * again at the next start. Comments are read as an editor shows them,
 * through the TypeScript compiler.
 *
 * @see ../../../docs/research/owed-work.md §4 (late work, a jump of the clock, failures, what the deck must read) and §8 (the API's doc wording)
 */
import ts from "typescript";
import { describe, expect, it } from "vitest";

const entry = new URL("../src/index.ts", import.meta.url).pathname;

const program = ts.createProgram([entry], { strict: true, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext, target: ts.ScriptTarget.ES2024, jsx: ts.JsxEmit.ReactJSX, jsxImportSource: "@liquideck/core", noEmit: true });
const checker = program.getTypeChecker();
const source = program.getSourceFile(entry);
if (source === undefined) throw new Error(`Cannot read ${entry}`);
const moduleSymbol = checker.getSymbolAtLocation(source);
if (moduleSymbol === undefined) throw new Error("The entry has no module symbol.");
const exported = new Map(checker.getExportsOfModule(moduleSymbol).map((symbol) => [symbol.name, symbol]));

/** The doc comment's text on an export, or on one of its members, with line breaks folded to spaces. */
function doc(name: string, member?: string): string {
  let symbol = exported.get(name);
  if (symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0) symbol = checker.getAliasedSymbol(symbol);
  if (symbol !== undefined && member !== undefined) symbol = symbol.members?.get(ts.escapeLeadingUnderscores(member));
  if (symbol === undefined) throw new Error(`No export ${name}${member === undefined ? "" : `.${member}`}`);
  return ts.displayPartsToString(symbol.getDocumentationComment(checker)).replaceAll(/\s+/g, " ");
}

describe("due work, in the doc comments (design §4, §8)", () => {
  it("says late work is performed late, once, and logged", () => {
    expect(doc("KeptSourceSpec", "due")).toContain("Work the deck finds already past is late: it is performed at once, given the clock, and logged");
    expect(doc("DueWork", "perform")).toContain("Such late work is performed, once, and logged as `<kept source>: what was due at <ISO moment> was performed late, at <ISO moment>`");
  });

  it("says a jump of the clock performs passed work at the end of the move", () => {
    expect(doc("KeptSourceSpec", "due")).toContain("work that falls due while the clock is moved is performed at the end of the move, late by the length of the jump");
    expect(doc("MountedDeck", "advanceTo")).toContain("Work a kept source has due that falls due on the way is performed at the end");
  });

  it("says due work is found only when a control reads the kept source, and that the deck's restart test shows the mistake", () => {
    expect(doc("KeptSourceSpec", "due")).toContain("The deck finds a kept source's due work only when a control reads that kept source");
    expect(doc("KeptSourceSpec", "due")).toContain("A deck's own restart test shows the mistake: started with the kept data past its moment, it fires nothing.");
  });

  it("says a failure is tried again at the next start, never on a cadence", () => {
    expect(doc("KeptSourceSpec", "due")).toContain("is performed again only when the deck next starts, never on a cadence");
  });

  it("says the work's runs start once its changes to kept data are kept", () => {
    expect(doc("DueWork", "perform")).toContain("Each run among them starts once every change the work made to kept data has been kept");
  });

  it("says to write `due`'s return type when its work writes the same kept source", () => {
    expect(doc("KeptSourceSpec", "due")).toContain("Write its return type, `DueWork | undefined`, as the example does");
  });

  it("lists due work among what falls due", () => {
    expect(doc("MountedDeck", "nextDue")).toContain("or work a kept source has due that this deck has not yet performed");
  });
});
