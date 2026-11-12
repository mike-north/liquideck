/**
 * The documentation a deck's author reads about due work. The doc comments
 * must say that late work is performed late and logged, that a jump of the
 * clock performs passed work at the end of the move, that work moved on to
 * a passed moment is performed again at once, that a kept source's due work
 * is found at the start only when a control reads that kept source (and
 * that a deck's own restart test shows the mistake), that a failure is
 * tried again at the next start, that only the build holding the kept data
 * performs it, and each line the deck logs about it. Comments are read as
 * an editor shows them, through the TypeScript compiler.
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

/** The log line forms a deck's author reads in the docs: a contract, so each is pinned as written. */
const LATE = "`<kept source>: what was due at <ISO moment> was performed late, at <ISO moment>`";
const STILL_DUE = "`<kept source>: what was due at <ISO moment> is still due after it was performed; it is performed again when the deck next starts`";
const NOT_PERFORMED = "`<kept source>: what was due at <ISO moment> was not performed: <why>`";
const NOT_WORKED_OUT = "`<kept source>: what is due could not be worked out: <why>`";

// Each fact is pinned by the few words that carry it, so a doc comment may
// be reworded without failing here, as long as it still says the fact.
describe("due work, in the doc comments (design §4, §8)", () => {
  it("says late work is performed late, once, and logged", () => {
    expect(doc("KeptSourceSpec", "due")).toMatch(/already past is late: it is performed at once/);
    expect(doc("DueWork", "perform")).toMatch(/late work is performed, once, and logged/);
    expect(doc("DueWork", "perform")).toContain(LATE);
  });

  it("says a jump of the clock performs passed work at the end of the move, and how lateness is told there", () => {
    expect(doc("KeptSourceSpec", "due")).toMatch(/performed at the end of the move, late/);
    expect(doc("MountedDeck", "advanceTo")).toMatch(/performed at the end: on time, .* when `moment` falls in that moment's beat; otherwise late/);
  });

  it("says work that moves itself on to a passed moment is performed again at once, and how to skip missed periods", () => {
    expect(doc("KeptSourceSpec", "due")).toMatch(/moves itself on to a moment that has also passed is performed again at once, late/);
    expect(doc("KeptSourceSpec", "due")).toMatch(/skip missed periods works out the next moment from `now`/);
  });

  it("says due work is found at the start only if a control reads the kept source, and that the deck's restart test shows the mistake", () => {
    const due = doc("KeptSourceSpec", "due");
    expect(due).toMatch(/only if a control reads that kept source/);
    expect(due).toMatch(/found only once a press, a run or a fetch first uses it/);
    expect(due).toMatch(/restart test shows the mistake/);
  });

  it("says a moment is performed once while the deck runs, and a failure is tried again at the next start, never on a cadence", () => {
    const due = doc("KeptSourceSpec", "due");
    expect(due).toMatch(/performed at most once while the deck runs/);
    expect(due).toMatch(/again only when the deck next starts, never on a cadence/);
    expect(due).toContain(STILL_DUE);
  });

  it("says only the build that holds the kept data runs the work, during a push too", () => {
    expect(doc("KeptSourceSpec", "due")).toMatch(/During a push, only the build that holds the kept data performs/);
    expect(doc("DueWork", "perform")).toMatch(/starts once every change the work made to kept data has been kept/);
    expect(doc("DueWork", "perform")).toMatch(/through a run's `write`/);
  });

  it("names every way the work is logged as not performed or not worked out", () => {
    expect(doc("DueWork", "perform")).toContain(NOT_PERFORMED);
    expect(doc("DueWork", "perform")).toMatch(/was not performed: <kept source> could not be kept: <why>/);
    expect(doc("KeptSourceSpec", "due")).toContain(NOT_WORKED_OUT);
    expect(doc("DueWork", "at")).toMatch(/An invalid `Date` makes nothing due/);
    const log = doc("MountOptions", "log");
    for (const form of [LATE, STILL_DUE, NOT_PERFORMED, NOT_WORKED_OUT]) expect(log).toContain(form);
  });

  it("says to write `due`'s return type, and names the error without it", () => {
    expect(doc("KeptSourceSpec", "due")).toMatch(/Write its return type, `DueWork \| undefined`/);
    expect(doc("KeptSourceSpec", "due")).toMatch(/TS7022/);
  });

  it("lists due work among what falls due", () => {
    expect(doc("MountedDeck", "nextDue")).toMatch(/work a kept source has due/);
  });
});
