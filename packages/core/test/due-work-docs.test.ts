/**
 * These tests pin editor-visible wording and single ownership of the due
 * contract. Runtime and TestDeck tests verify the behavior; matching prose
 * here does not establish that an implementation honors it.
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


describe("editor-visible due wording", () => {
  it("opens with meaning and omission before its numbered rules", () => {
    expect(doc("KeptSourceSpec", "due")).toMatch(/^The work this kept source has due, given what it keeps: the moment, and what the deck performs then\. Left out, or returning `undefined`, nothing is due\./);
  });
  it("keeps the rules once and uses plain behavior wording", () => {
    const due = doc("KeptSourceSpec", "due");
    expect(due).toContain("A moment missed because its group was busy is logged and not performed later");
    expect(due).toContain("Due work never supersedes or holds a run, press or write");
    expect(due).toContain("never performed twice");
    expect(due).toContain("strictly before the clock");
    expect(due).toContain("its data was not yet read");
    expect(due).toContain("earlier part's change stays");
    expect(doc("DueWork")).toMatch(/^Work a kept source has due: the moment, and what the deck performs then, because of what it keeps/);
    expect(doc("DueWork")).toContain("two independent moments");
    expect(doc("DueWork")).not.toContain("1.");
    for (const text of [due, doc("DueWork"), doc("DueWork", "perform"), doc("MountOptions", "log")]) {
      for (const old of ["this version", "known limit", "opportunity", "open execution", "#359"]) expect(text).not.toContain(old);
    }
  });
  it("states loaded-source discovery and equal-clock scheduling", () => {
    const due = doc("KeptSourceSpec", "due");
    expect(due).toContain("only on a kept source it has loaded");
    expect(due).toContain("every placed key on every page");
    expect(due).toContain("container opens");
    expect(due).toContain("equal to the clock");
    expect(doc("DueWork", "at")).toContain("must not be before the deck clock");
    expect(doc("DueWork", "at")).toContain("last performed or skipped");
  });
  it("documents invalid descriptions and circular source/action inference", () => {
    expect(doc("KeptSourceSpec", "due")).toContain("Pure");
    expect(doc("KeptSourceSpec", "due")).toContain("TS7022");
    expect(doc("DueWork", "at")).toContain("invalid Date");
  });
});
