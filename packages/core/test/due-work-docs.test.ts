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

/** The author-facing log forms belong to the numbered rules, not a second timing specification. */
const WAIT = "`<kept source>: what was due at <ISO moment> is waiting for an open run of its exclusive group`";
const LATE = "`<kept source>: what was due at <ISO moment> was performed late, at <ISO moment>`";
const STILL_DUE = "`<kept source>: what was due at <ISO moment> is still due after it was performed; it is performed again when the deck next starts`";
const NOT_PERFORMED = "`<kept source>: what was due at <ISO moment> was not performed: <why>`";
const FAILED = "`<kept source>: what was due at <ISO moment> was not performed: <action> failed: <why>`";
const NOT_WORKED_OUT = "`<kept source>: what is due could not be worked out: <why>`";
const PERFORMED_ALREADY = "`<kept source>: what is due at <ISO moment> was performed already; it is performed again when the deck next starts`";

describe("the due-work rules in the public contract", () => {
  it("opens with the five rules and keeps their order", () => {
    const due = doc("KeptSourceSpec", "due");
    expect(due).toMatch(/^1\. One piece of work/);
    const starts = ["1. One piece", "2. Work is performed", "3. Runs start", "4. Within one running deck", "5. Only a press"];
    for (let index = 1; index < starts.length; index += 1) expect(due.indexOf(starts[index] ?? "")).toBeGreaterThan(due.indexOf(starts[index - 1] ?? ""));
    expect(due).not.toContain("DueWork.perform");
  });

  it("states one open piece and group waiting without supersession or early successor effects", () => {
    const due = doc("KeptSourceSpec", "due");
    expect(due).toContain("Due work never supersedes a run");
    expect(due).toContain("one waiting description");
    expect(due).toContain("later moment replaces");
    expect(due).toContain("changes, messages and page changes wait too");
    expect(due).toContain(WAIT);
  });

  it("states late work and clock-jump timing with the late log form", () => {
    const due = doc("KeptSourceSpec", "due");
    expect(due).toContain("performed at the end of the move");
    expect(due).toContain(LATE);
    expect(doc("MountedDeck", "advanceTo")).toMatch(/performed at the end: on time, .* when `moment` falls in that moment's beat; otherwise late/);
    expect(due).toContain("from `perform`'s `now`, passed in its action's payload, rather than from the moment that was due");
  });

  it("states saved changes, expected ending and the failed-save and still-due reports", () => {
    const due = doc("KeptSourceSpec", "due");
    expect(due).toContain("Runs start only after their expected changes");
    expect(due).toContain("only the build holding that data");
    expect(due).toContain("End the work through an action's expected change");
    expect(due).toContain("a run's write or a follow-on");
    expect(due).toContain("could not be kept: <why>");
    expect(due).toContain(STILL_DUE);
  });

  it("states ordinary failure, its single report and next-start retry without another attempt while running", () => {
    const due = doc("KeptSourceSpec", "due");
    expect(due).toContain("never performed twice for one moment");
    expect(due).toContain("not retried while the deck runs");
    expect(due).toContain("tried again at the next start because its change was taken back");
    expect(due).toContain("own kept write stays kept");
    expect(due).toContain(FAILED);
    expect(due).toContain(PERFORMED_ALREADY);
    expect(due).not.toContain("was written after");
    expect(due).not.toContain("at most once");
  });

  it("judges the earlier press's whole change and names only real changed moments as stale", () => {
    const due = doc("KeptSourceSpec", "due");
    expect(due).toContain("before the run");
    expect(due).toContain("whole change");
    expect(due).toContain("intermediate write or take-back");
    expect(due).toContain("A later press, an unchanged moment and a press made before a follow-on existed never make that run stale");
    expect(due).toContain("different work due at the same moment");
    expect(due).toContain("a press changed what was due");
  });

  it("narrows startup discovery to placed controls and leaves read-driven source tests distinct", () => {
    const due = doc("KeptSourceSpec", "due");
    expect(due).toContain("placed keys on every page, the dials and the strip layer");
    expect(due).toContain("Container content is read only while open on the page showing");
    expect(due).toContain("assert the fired actions before reading");
    expect(due).toContain("test read itself discovers");
  });

  it("documents pure data-derived work, invalid descriptions and the circular-inference annotation", () => {
    const due = doc("KeptSourceSpec", "due");
    expect(due).toContain("Nothing about the work is kept beyond the data; it is worked out again each time");
    expect(due).toContain("Pure");
    expect(due).toContain(NOT_WORKED_OUT);
    expect(due).toContain("DueWork | undefined");
    expect(due).toContain("TS7022");
    expect(doc("DueWork", "at")).toContain("An invalid `Date` makes nothing due");
  });

  it("keeps perform short and points to the rules once", () => {
    const perform = doc("DueWork", "perform");
    expect(perform).toContain("as a press returns it");
    expect(perform).toContain(LATE);
    expect(perform).toContain("End the work through an action's expected change");
    expect(perform).toContain("not retried while the deck runs");
    expect(perform).toContain("tried again at the next start because its change was taken back");
    expect(perform).toContain("may already have affected the world");
    expect(perform.match(/KeptSourceSpec\.due/g)).toHaveLength(1);
    for (const old of ["Period ordering", "saves retain", "read its own fields through `this`", "at most once"]) expect(perform).not.toContain(old);
  });

  it("has a complete recurring source example whose action receives perform's clock", () => {
    let symbol = exported.get("DueWork");
    if (symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0) symbol = checker.getAliasedSymbol(symbol);
    const text = ts.displayPartsToString(symbol?.getJsDocTags(checker).find((tag) => tag.name === "example")?.text);
    expect(text).toContain("defineKeptSource({");
    for (const field of ["name:", "shape:", "initial:", "due:"]) expect(text).toContain(field);
    expect(text).toMatch(/perform: \(now\) => \w+\(now\)/);
  });

  it("keeps every report family in MountOptions.log, including the failed action reason", () => {
    const log = doc("MountOptions", "log");
    for (const form of [WAIT, LATE, STILL_DUE, PERFORMED_ALREADY, NOT_PERFORMED, NOT_WORKED_OUT]) expect(log).toContain(form);
    expect(log).toContain("`<action> failed: <why>`");
    expect(log).not.toContain("was written after");
    expect(doc("MountedDeck", "nextDue")).toContain("work a kept source has due");
  });
});
