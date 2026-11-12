/**
 * The documentation a deck's author reads about due work. The doc comments
 * must say that late work is performed late and logged, that a jump of the
 * clock performs passed work at the end of the move, that work moved on to
 * a passed moment is performed again at once, that a kept source's due work
 * is found at the start only when a control reads that kept source (and
 * that a deck's own restart test shows the mistake), that a failure is
 * tried again at the next start only if its change can be taken back,
 * that only the build holding the kept data
 * performs it, when the deck checks that the work ended and why it must end
 * through an expected change, which moments it remembers, and each line the
 * deck logs about it. Comments are read as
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
const PERFORMED_ALREADY = "`<kept source>: what is due at <ISO moment> was performed already; it is performed again when the deck next starts`";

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

  it("says catch-up waits for the open work to end, and how to skip missed periods", () => {
    expect(doc("KeptSourceSpec", "due")).toMatch(/asks again only after the open work ends/);
    expect(doc("KeptSourceSpec", "due")).toMatch(/skip missed periods works out the next moment from `now`/);
  });

  it("says due work is found at the start only if a control reads the kept source, and that the deck's restart test shows the mistake", () => {
    const due = doc("KeptSourceSpec", "due");
    expect(due).toMatch(/only if a control reads that kept source/);
    expect(due).toMatch(/found only once a press, a run or a fetch first uses it/);
    expect(due).toMatch(/restart test shows the mistake/);
  });

  it("says a moment is performed once while the deck runs, and a failure is tried at the next start unless a later source write preserves its change", () => {
    const due = doc("KeptSourceSpec", "due");
    expect(due).toMatch(/performed at most once while the deck runs/);
    expect(due).toMatch(/again only when the deck next starts, never on a cadence/);
    expect(due).toContain(STILL_DUE);
    expect(due).toContain("unless a later write to that kept source prevents the take-back");
    expect(due).toContain("not performed");
    expect(due).toContain("separate kept source");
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
    for (const form of [LATE, STILL_DUE, PERFORMED_ALREADY, NOT_PERFORMED, NOT_WORKED_OUT]) expect(log).toContain(form);
    for (const why of ["`<action> was superseded by another run of its group.`", "`its perform is not a function`", "`it gave <null or the type it gave>, not due work or undefined`"]) expect(log).toContain(why);
    expect(doc("DueWork", "perform")).toMatch(/with `<action> was superseded by another run of its group.` as the reason/);
    expect(doc("DueWork", "perform")).toMatch(/logged as a press's is, `<action> was not performed: <kept source>: <why>`/);
  });

  it("says when the deck checks that the work ended, that it must end through an expected change, and what a push does to work that ends through a run's write", () => {
    expect(doc("KeptSourceSpec", "due")).toMatch(/checks this as the work's runs are handed to the world, or at once when it starts none/);
    const perform = doc("DueWork", "perform");
    expect(perform).toMatch(/End the work through the expected change of an action this returns/);
    expect(perform).toMatch(/a push can have it performed twice/);
    expect(perform).toMatch(/The user then sees the work twice/);
  });

  it("says each run that waits behind a press is checked on its own, and what the user sees when a later one is not started", () => {
    const perform = doc("DueWork", "perform");
    expect(perform).toMatch(/decided for each waiting or open run/);
    expect(perform).toMatch(/If an earlier run of the work already reached the world, what it did stands/);
    expect(perform).toMatch(/forgets the moment, so it performs the work again, messages and page changes included/);
  });

  it("says completed moments are retained throughout a mounted deck and logs work restored at one", () => {
    const due = doc("KeptSourceSpec", "due");
    expect(due).toMatch(/remembers every attempted moment until it stops/);
    expect(due).toContain(PERFORMED_ALREADY);
  });

  it("states period ordering and its cost once, and links the other timing docs to it", () => {
    const due = doc("KeptSourceSpec", "due");
    expect(due).toContain("A long run holds back this work's next period");
    expect(due).toContain("late or on time, whatever their action groups");
    expect(due).toContain("Nothing of a later period is performed early");
    expect(due).toContain("its changes, messages and page changes wait too");
    expect(due).toContain("A press of the group still supersedes every run");
    expect(due).toContain("steps from what is kept");
    expect(doc("MountedDeck", "advanceTo")).toContain("KeptSourceSpec.due");
    expect(doc("MountedDeck", "advanceTo")).not.toContain("in an exclusive group");
    expect(doc("MountOptions", "changed")).toMatch(/a kept source's due work was performed on its own/);
  });

  it("says only press changes make waiting work stale, and that dropped work is logged", () => {
    const perform = doc("DueWork", "perform");
    expect(perform).toContain("Only a press that arrived before the run");
    expect(perform).toContain("changes the due moment to another moment or none");
    expect(perform).toContain("A later press, an unchanged moment and a press made before a follow-on existed never make that run stale");
    expect(perform).toContain("Due work's writes and take-backs never do");
    expect(perform).toContain("a press changed what was due");
    expect(perform).not.toContain("A run that does not start logs nothing");
    expect(doc("MountOptions", "log")).toContain("a press changed what was due");
  });

  it("says perform keeps its receiver", () => {
    expect(doc("DueWork", "perform")).toContain("The deck calls it on the object `due` returned");
    expect(doc("DueWork", "perform")).toContain("read its own fields through `this`");
  });

  it("states the one-period stop loss and makes failed effects safe to repeat", () => {
    const perform = doc("DueWork", "perform");
    expect(perform).toContain("Stopping before it is done can lose the one open period");
    expect(perform).toContain("Make its effects safe to repeat");
    expect(perform).toContain("a failed run is tried again at the next start");
  });

  it("states that the stale check identifies work only by its moment", () => {
    expect(doc("DueWork", "perform")).toContain("This rule identifies work only by its moment");
    expect(doc("DueWork", "perform")).toContain("different work due at the same moment");
  });

  it("covers supersession in the world and the bound on successful work", () => {
    const perform = doc("DueWork", "perform");
    expect(perform).toContain("superseded after it reached the world");
    expect(perform).toContain("Successful work is not performed twice for one moment");
    expect(doc("MountOptions", "log")).toContain("unless the log already accounts for it");
  });

  it("says to write `due`'s return type, and names the error without it", () => {
    expect(doc("KeptSourceSpec", "due")).toMatch(/Write its return type, `DueWork \| undefined`/);
    expect(doc("KeptSourceSpec", "due")).toMatch(/TS7022/);
    expect(doc("KeptSourceSpec", "due")).toMatch(/when its work is an action whose expected change writes this same kept source/);
  });

  it("lists due work among what falls due", () => {
    expect(doc("MountedDeck", "nextDue")).toMatch(/work a kept source has due/);
  });
});
