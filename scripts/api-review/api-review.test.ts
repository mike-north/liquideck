/**
 * Tests for the API review material: report path detection, symbol
 * attribution from a unified diff of API Extractor reports, and TSDoc lookup.
 *
 * @see https://api-extractor.com/pages/overview/demo_api_report/
 * @see https://tsdoc.org/
 * @see https://www.gnu.org/software/diffutils/manual/html_node/Detailed-Unified.html
 */
import { describe, expect, it } from "vitest";

import {
  changedReports,
  closedIssue,
  findSymbolSource,
  findSymbolSources,
  packageOfReport,
  parseReportDiff,
  renderMaterial,
} from "./api-review.ts";

/** A synthetic report diff adding deck definitions and device facts to core. */
const CORE_DIFF = `diff --git a/packages/core/etc/core.api.md b/packages/core/etc/core.api.md
index 22c536c..36a83e9 100644
--- a/packages/core/etc/core.api.md
+++ b/packages/core/etc/core.api.md
@@ -20,15 +20,62 @@ export interface KeySpec<Value> {
 // @public
 export function key<Value>(definition: KeySpec<Value>): Key;
 
+// @public
+export interface DeckSpec {
+    readonly device: DeviceType;
+    readonly pages: readonly Page[];
+}
+
 // @public
 export function defineRoles<const Names extends readonly string[]>(names: Names): Roles<Names[number]>;
 
+// @public
+export function defineDeck(spec: DeckSpec): Deck;
+
 // @public
 export type Frame = KeyControl;
 
+// @public
+export const STREAM_DECK_PLUS_XL = 13;
+
 // @public
 export interface KeyControl {
     readonly type: "tap";
`;

/** A new report, as a diff from /dev/null. */
const NEW_REPORT_DIFF = `diff --git a/packages/simulator/etc/simulator.api.md b/packages/simulator/etc/simulator.api.md
new file mode 100644
index 0000000..ecc0891
--- /dev/null
+++ b/packages/simulator/etc/simulator.api.md
@@ -0,0 +1,12 @@
+## API Report File for "@liquideck/simulator"
+
+\`\`\`ts
+
+import type { DeckSpec } from '@liquideck/core';
+
+// @public
+export function mountDeckViewer(root: HTMLElement, deck: Deck, options: DeckViewerOptions): DeckViewer;
+
+// @public
+export interface DeckViewerOptions {
+    readonly layout: DeckSpec;
`;

/** A member edited inside an existing interface, and a symbol removed. */
const EDIT_DIFF = `diff --git a/packages/core/etc/core.api.md b/packages/core/etc/core.api.md
--- a/packages/core/etc/core.api.md
+++ b/packages/core/etc/core.api.md
@@ -40,10 +40,7 @@ export function deviceFacts(type: DeviceType): DeviceFacts;
 // @public
 export interface KeyControl {
     readonly column: number;
-    readonly row: number;
+    readonly row: number | undefined;
 }
 
-// @public
-export type Control = KeyControl;
-
 // @public
 export const STREAM_DECK_PLUS_XL = 13;
`;

/**
 * A diff that adds one member to an interface whose declaration line is more
 * than three lines above the hunk, so it is not in the hunk's context. git
 * names the enclosing declaration only in the hunk header (its function
 * context: the last unindented line before the hunk).
 */
const MEMBER_ADDED_DIFF = `diff --git a/packages/headless/etc/headless.api.md b/packages/headless/etc/headless.api.md
index 1111111..2222222 100644
--- a/packages/headless/etc/headless.api.md
+++ b/packages/headless/etc/headless.api.md
@@ -30,6 +30,7 @@ export interface HeadlessDeck {
     readonly b: number;
     readonly c: number;
     readonly d: number;
+    readonly source: string;
     readonly e: number;
     readonly f: number;
     readonly g: number;
@@ -60,6 +61,8 @@ export interface HeadlessSurface {
     readonly h: number;
     readonly i: number;
     readonly j: number;
+    readonly rendered: string;
+
 // @public
 export interface Unrelated {
     readonly k: number;
`;

describe("changedReports", () => {
  it("keeps committed API report paths and drops everything else", () => {
    expect(
      changedReports([
        "packages/core/etc/core.api.md",
        "packages/core/src/layout.ts",
        "docs/process.md",
        "packages/simulator/etc/simulator.api.md",
        "examples/sample-deck/etc/sample.api.md",
      ]),
    ).toEqual(["packages/core/etc/core.api.md", "packages/simulator/etc/simulator.api.md"]);
  });

  it("names the package a report belongs to", () => {
    expect(packageOfReport("packages/testing/etc/testing.api.md")).toBe("testing");
    expect(() => packageOfReport("packages/testing/src/index.ts")).toThrow("not an API report path");
  });
});

describe("parseReportDiff", () => {
  it("attributes added declarations to their symbols with head line numbers", () => {
    // Hunk starts at new line 20; "// @public" of DeckSpec is new line 23, so the declaration is 24.
    expect(parseReportDiff(CORE_DIFF)).toEqual([
      {
        report: "packages/core/etc/core.api.md",
        packageName: "core",
        symbols: [
          { name: "DeckSpec", change: "added", line: 24 },
          { name: "defineDeck", change: "added", line: 33 },
          { name: "STREAM_DECK_PLUS_XL", change: "added", line: 39 },
        ],
      },
    ]);
  });

  it("reads a brand-new report and ignores its prose and import lines", () => {
    const [change] = parseReportDiff(NEW_REPORT_DIFF);
    expect(change?.packageName).toBe("simulator");
    expect(change?.symbols).toEqual([
      { name: "mountDeckViewer", change: "added", line: 8 },
      { name: "DeckViewerOptions", change: "added", line: 11 },
    ]);
  });

  it("marks a member edit as a change to the enclosing symbol and a deleted declaration as removed", () => {
    const [change] = parseReportDiff(EDIT_DIFF);
    expect(change?.symbols).toEqual([
      { name: "KeyControl", change: "changed", line: 41 },
      { name: "Control", change: "removed" },
    ]);
  });

  // Regression for #160: a member added to an existing interface was missing
  // from the changed-symbol list when the declaration was outside the hunk.
  it("lists the interface that gains a member even when its declaration is outside the hunk (#160)", () => {
    const [change] = parseReportDiff(MEMBER_ADDED_DIFF);
    expect(change?.symbols.map((symbol) => [symbol.name, symbol.change])).toEqual([
      ["HeadlessDeck", "changed"],
      ["HeadlessSurface", "changed"],
    ]);
  });

  it("lists the interface as changed when its declaration line is hunk context and a member is added (#160)", () => {
    const diff = `--- a/packages/core/etc/core.api.md
+++ b/packages/core/etc/core.api.md
@@ -10,3 +10,4 @@
 export interface Thing {
     a: string;
+    b: string;
 }
`;
    const [change] = parseReportDiff(diff);
    expect(change?.symbols).toEqual([{ name: "Thing", change: "changed", line: 10 }]);
  });

  // The shape issue #37 reported: one member's type changes and another is
  // added in the same existing interface, declaration outside the hunk.
  it("lists the interface once as changed when one member changes and another is added (#37)", () => {
    const diff = `--- a/packages/simulator/etc/simulator.api.md
+++ b/packages/simulator/etc/simulator.api.md
@@ -20,5 +20,6 @@ export interface Simulator {
     close(): void;
-    displayed(): Frame;
+    displayed(): readonly Frame[];
+    readonly isAnimating: boolean;
     press(key: number): void;
 }
`;
    const [change] = parseReportDiff(diff);
    expect(change?.symbols.map((symbol) => [symbol.name, symbol.change])).toEqual([["Simulator", "changed"]]);
  });

  it("does not blame the hunk-header symbol for lines of the next declaration (#160)", () => {
    const [change] = parseReportDiff(MEMBER_ADDED_DIFF);
    expect(change?.symbols.map((symbol) => symbol.name)).not.toContain("Unrelated");
  });

  it("ignores files in the diff that are not API reports", () => {
    const diff = `diff --git a/packages/core/src/surface.ts b/packages/core/src/surface.ts
--- a/packages/core/src/surface.ts
+++ b/packages/core/src/surface.ts
@@ -1,2 +1,3 @@
 export interface KeyControl {
+  readonly row: number;
 }
`;
    expect(parseReportDiff(diff)).toEqual([]);
  });

  it("returns an empty symbol list when only imports changed", () => {
    const diff = `diff --git a/packages/testing/etc/testing.api.md b/packages/testing/etc/testing.api.md
--- a/packages/testing/etc/testing.api.md
+++ b/packages/testing/etc/testing.api.md
@@ -5,3 +5,4 @@
 import type { Key } from '@liquideck/core';
+import type { DeckSpec } from '@liquideck/core';
 import type { Frame } from '@liquideck/core';
`;
    expect(parseReportDiff(diff)).toEqual([
      { report: "packages/testing/etc/testing.api.md", packageName: "testing", symbols: [] },
    ]);
  });
});

const SOURCE = `/**
 * Surface controls: where a deck sends an image.
 */

/**
 * The position of one key on the deck's key grid.
 *
 * @public
 */
export interface KeyControl {
  readonly row: number;
}

export function undocumented(): void {}

/** A one-line doc. */

export const SPACED = 1;
`;

describe("findSymbolSource", () => {
  it("returns the TSDoc block directly above the declaration", () => {
    expect(findSymbolSource(SOURCE, "KeyControl")).toEqual({
      declaration: "export interface KeyControl {",
      tsdoc: "/**\n * The position of one key on the deck's key grid.\n *\n * @public\n */",
    });
  });

  it("reports a declaration without TSDoc and does not borrow the module comment", () => {
    expect(findSymbolSource(SOURCE, "undocumented")).toEqual({ declaration: "export function undocumented(): void {}" });
  });

  it("accepts whitespace between the comment and the declaration", () => {
    expect(findSymbolSource(SOURCE, "SPACED")?.tsdoc).toBe("/** A one-line doc. */");
  });

  it("returns undefined when the file does not export the symbol", () => {
    expect(findSymbolSource(SOURCE, "Missing")).toBeUndefined();
    // A mention inside another declaration is not a declaration.
    expect(findSymbolSource(SOURCE, "row")).toBeUndefined();
  });

  it("searches files in order and reports the file that declares each symbol", () => {
    const sources = new Map([
      ["packages/core/src/index.ts", "export { KeyControl } from './surface.js';"],
      ["packages/core/src/surface.ts", SOURCE],
    ]);
    const found = findSymbolSources(sources, ["KeyControl", "Nowhere"], "packages/core/src/index.ts");
    expect(found.get("KeyControl")?.file).toBe("packages/core/src/surface.ts");
    expect(found.get("Nowhere")).toBeUndefined();
  });
});

describe("findSymbolSources: the declaration the package exports", () => {
  const ENTRY = "packages/core/src/index.ts";
  const INTERNAL = "/** The internal client's source. Not public. */\nexport interface Source<Data> {";
  const PUBLIC = "/** The public source. */\nexport interface Source<Data> {";

  it("shows the doc of the declaration the entry re-exports when another file declares the same name first", () => {
    // Regression: two files declare `Source`; the internal one is listed first
    // and used to win. The entry re-exports the one in types.ts.
    const sources = new Map([
      [ENTRY, 'export type { Feed, Source } from "./types.js";\nexport type { FetchContext } from "./source-client.js";'],
      ["packages/core/src/source-client.ts", INTERNAL],
      ["packages/core/src/types.ts", PUBLIC],
    ]);
    const found = findSymbolSources(sources, ["Source"], ENTRY).get("Source");
    expect(found?.file).toBe("packages/core/src/types.ts");
    expect(found?.tsdoc).toBe("/** The public source. */");
  });

  it("follows a renaming re-export to the local declaration", () => {
    const sources = new Map([
      [ENTRY, 'export { Inner as Source } from "./types.js";'],
      ["packages/core/src/a.ts", INTERNAL],
      ["packages/core/src/types.ts", "/** Renamed. */\nexport interface Inner {"],
    ]);
    const found = findSymbolSources(sources, ["Source"], ENTRY).get("Source");
    expect(found?.file).toBe("packages/core/src/types.ts");
    expect(found?.tsdoc).toBe("/** Renamed. */");
  });

  it("follows a chain of re-exports and an export-star", () => {
    const sources = new Map([
      [ENTRY, 'export * from "./draw/index.js";'],
      ["packages/core/src/other.ts", INTERNAL],
      ["packages/core/src/draw/index.ts", 'export { Source } from "./deep.js";'],
      ["packages/core/src/draw/deep.ts", PUBLIC],
    ]);
    expect(findSymbolSources(sources, ["Source"], ENTRY).get("Source")?.file).toBe("packages/core/src/draw/deep.ts");
  });

  it("finds a symbol the entry file declares itself", () => {
    const sources = new Map([
      [ENTRY, "/** Here. */\nexport const BEAT = 1;"],
      ["packages/core/src/other.ts", "export const BEAT = 2;"],
    ]);
    expect(findSymbolSources(sources, ["BEAT"], ENTRY).get("BEAT")?.file).toBe(ENTRY);
  });

  it("does not take a re-export of a different name for the symbol", () => {
    const sources = new Map([
      [ENTRY, 'export type { Feed } from "./types.js";'],
      ["packages/core/src/types.ts", "export interface Feed {\n}\nexport interface Source<Data> {"],
    ]);
    // Not exported by the entry, so it falls back to the declaring file.
    expect(findSymbolSources(sources, ["Source"], ENTRY).get("Source")?.file).toBe("packages/core/src/types.ts");
  });
});

describe("closedIssue", () => {
  it("reads the ticket number from a Closes line, case-insensitively", () => {
    expect(closedIssue("Closes #3.\n\n## Outcome")).toBe(3);
    expect(closedIssue("fixes #12")).toBe(12);
    expect(closedIssue("See #3 for context")).toBeUndefined();
  });
});

describe("renderMaterial", () => {
  it("lists each changed symbol with its head line and marks symbols without TSDoc", () => {
    const markdown = renderMaterial({
      pr: 28,
      title: "Ticket 3",
      body: "Closes #3.",
      headSha: "abc",
      reportDiff: CORE_DIFF,
      changes: parseReportDiff(CORE_DIFF),
      sources: new Map([
        ["DeckSpec", { file: "packages/core/src/layout.ts", declaration: "export interface DeckSpec {", tsdoc: "/** x */" }],
        ["defineDeck", { file: "packages/core/src/layout.ts", declaration: "export function defineDeck(" }],
        ["STREAM_DECK_PLUS_XL", undefined],
      ]),
      reportsAtHead: new Map([["packages/core/etc/core.api.md", "## API Report File"]]),
    });
    expect(markdown).toContain("- `DeckSpec`: added at line 24");
    expect(markdown).toContain("// (no TSDoc)\nexport function defineDeck(");
    expect(markdown).toContain("### `STREAM_DECK_PLUS_XL`\n\nNot declared in this package's source");
    expect(markdown).not.toContain("## Ticket");
  });
});
