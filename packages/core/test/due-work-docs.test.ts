/** Editor-visible documentation must state the on-time opportunity and its loss boundaries. */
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


describe("the on-time due contract", () => {
  it("states the clock, busy skip, supersession, failure, uniqueness and startup boundaries", () => {
    const due = doc("KeptSourceSpec", "due");
    for (const phrase of ["1.", "2.", "3.", "4.", "5.", "6.", "end of the move", "exclusive group was busy", "superseded", "failed", "never performed twice", "already past"]) expect(due).toContain(phrase);
  });
  it("states busy loss as a known version limit on both entry points", () => {
    for (const text of [doc("KeptSourceSpec", "due"), doc("DueWork")]) {
      expect(text).toContain("logged and never performed later");
      expect(text).toContain("known limit of this version");
      expect(text).not.toContain("#359");
    }
  });
  it("removes waiting, late recovery and startup discovery from the author contract", () => {
    for (const text of [doc("KeptSourceSpec", "due"), doc("DueWork", "perform"), doc("MountOptions", "log"), doc("MountedDeck", "advanceTo")]) {
      for (const old of ["was performed late, at", "is waiting for an open run", "next starts", "placed keys on every page", "a press changed what was due"]) expect(text).not.toContain(old);
    }
  });
  it("documents invalid descriptions and circular source/action inference", () => {
    expect(doc("KeptSourceSpec", "due")).toContain("Pure");
    expect(doc("KeptSourceSpec", "due")).toContain("TS7022");
    expect(doc("DueWork", "at")).toContain("invalid Date");
  });
});
