/**
 * Tests for the intent share's set-aside rules.
 *
 * Every expectation is written from the rules as the standard and the
 * simplification pass state them, never from what the code returns: the
 * study's rules (imports, comments, declaration and opening lines, test
 * blocks, lines that only close) and the pass's JSX rules (a lone opening
 * tag, a tag with no attributes, a closing tag, `/>`, `return (`,
 * `) : (`, `return Ring({`), with an element that has an attribute on its
 * line counted.
 *
 * @see ../../docs/legibility-phase.md, "Measurement": what is set aside.
 * @see https://www.typescriptlang.org/docs/handbook/jsx.html for the JSX forms.
 * @see https://git-scm.com/docs/git#_environment_variables for `GIT_CONFIG_GLOBAL`, `GIT_DIR` and `GIT_EXTERNAL_DIFF`.
 * @see https://git-scm.com/docs/git-diff for `--no-index`, `--no-ext-diff` and `--no-textconv`.
 */
import { chmod, mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";

import { scrutinizedLines, setAside } from "./scrutinized.ts";
import type { ScrutinizedLine } from "./scrutinized.ts";

/** Synthetic import fixtures stay in the checkout; only their own directories are removed. */
const temporary: string[] = [];

/** Scrutinize synthetic source without resolving or executing any of its imports. */
async function importChange(before: string | undefined, after: string, file = "key.ts"): Promise<ScrutinizedLine[]> {
  const parent = fileURLToPath(new URL("../../temp/", import.meta.url));
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, "scrutinized-import-"));
  temporary.push(root);
  const baseline = join(root, "baseline");
  const project = join(root, "project");
  await mkdir(baseline);
  await mkdir(project);
  if (before !== undefined) await writeFile(join(baseline, file), before);
  await writeFile(join(project, file), after);
  return scrutinizedLines(baseline, project);
}

afterEach(async () => {
  for (const dir of temporary.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe("the set-aside rules", () => {
  it.each([
    ["", "blank"],
    ["   // a comment", "comment"],
    [" * a doc comment line", "comment"],
    ['import { Ring } from "@liquideck/core";', "import"],
    ['export { focusKey } from "./focus.js";', "re-export"],
    ["export const focusKey = key({", "declaration"],
    ["export function opKey(list: List, op: Op, armed: Armed): Key {", "declaration"],
    ["interface Gauge {", "declaration"],
    ["export default defineDeck({", "declaration"],
    ['describe("the lights", () => {', "test block"],
    ['  it("reverts when Govee refuses it", async () => {', "test block"],
    ["  });", "closing"],
    ["    ],", "closing"],
    ["  show: ({ status, left }) => {", "arrow opening"],
    ["  show: (count) => (", "arrow opening"],
    ["  show: ({ value, stale }) => Ring({", "arrow opening"],
    ["] as const;", "closing"],
  ])("sets aside %j as %s, as the study's rules do", (line, what) => {
    expect(setAside(line)).toBe(what);
  });

  it.each([
    ["    <Ring", "jsx opening"],
    ["      <g>", "jsx opening"],
    ["    <>", "jsx opening"],
    ["      </g>", "jsx closing"],
    ["    </>", "jsx closing"],
    ["    />", "jsx closing"],
    ["    />,", "jsx closing"],
    ["    >", "jsx closing"],
    ["    return (", "opening"],
    ["    ) : (", "closing"],
    ["    return Ring({", "opening"],
    ["    );", "closing"],
  ])("sets aside the JSX and object-form line %j, as the pass's section 5 says", (line, what) => {
    expect(setAside(line)).toBe(what);
  });

  it.each([
    '    <Ring color={color} text={status === "done" ? "done" : mmss(left)} label={label} glow={lit ? 1 : 0} breathe={breathe} />',
    '    <Ring color="#ff9f0a"',
    "      text={left}",
    "      glow={lit ? 1 : 0}",
    '    <text x={72} y={80} fontSize={40}>',
    '    color: "#ff9f0a",',
    "    const { color, label, lit, breathe } = STATUS[status];",
    '    tap: () => openApp("com.omnigroup.OmniFocus4"),',
  ])("counts %j, a line that says something", (line) => {
    expect(setAside(line)).toBeUndefined();
  });
});

describe("scrutinizedLines", () => {
  it("sets aside a real static import owned by an ambient module in a declaration file", async () => {
    const text = [
      'declare module "sentinel-types" { export interface Route { readonly color: string } }',
      'declare module "sentinel-api" {',
      '  import { Route } from "sentinel-types";',
      '  export interface Picture { route: Route }',
      "}",
      "",
    ].join("\n");
    expect(await importChange(undefined, text, "types.d.ts")).toEqual([
      { location: "types.d.ts:1", line: 'declare module "sentinel-types" { export interface Route { readonly color: string } }' },
      { location: "types.d.ts:2", line: 'declare module "sentinel-api" {' },
      { location: "types.d.ts:4", line: '  export interface Picture { route: Route }' },
    ]);
  });

  it.each(["\n", "\r\n"])("excludes multiple ambient imports in full, keeping adjacent declarations with %j line endings", async (eol) => {
    const ending = eol === "\r\n" ? "\r" : "";
    const text = [
      'declare module "sentinel-types" { export interface Route { color: string } export interface Palette { color: string } }',
      'declare module "sentinel-api" {',
      "  import {",
      "    Route,",
      '  } from "sentinel-types"; const tint = "#ff3b30";',
      '  import type { Palette } from "sentinel-types";',
      "  export interface Picture { route: Route; palette: Palette; tint: typeof tint }",
      "}",
      "",
    ].join(eol);
    expect(await importChange(undefined, text, "types.d.ts")).toEqual([
      { location: "types.d.ts:1", line: `declare module "sentinel-types" { export interface Route { color: string } export interface Palette { color: string } }${ending}` },
      { location: "types.d.ts:2", line: `declare module "sentinel-api" {${ending}` },
      { location: "types.d.ts:5", line: `  } from "sentinel-types"; const tint = "#ff3b30";${ending}` },
      { location: "types.d.ts:7", line: `  export interface Picture { route: Route; palette: Palette; tint: typeof tint }${ending}` },
    ]);
  });

  it.each(["\n", "\r\n"])("excludes an added ambient import member when its opening is outside the diff with %j line endings", async (eol) => {
    const ending = eol === "\r\n" ? "\r" : "";
    const declarations = 'declare module "sentinel-types" { export interface Route { color: string } export interface Palette { color: string } }';
    const before = [declarations, 'declare module "sentinel-api" {', "  import {", "    Route,", '  } from "sentinel-types";', "  export interface Picture { route: Route }", "}", ""].join(eol);
    const after = [declarations, 'declare module "sentinel-api" {', "  import {", "    Route,", "    Palette,", '  } from "sentinel-types";', "  export interface Picture { route: Route; palette: Palette }", "}", ""].join(eol);
    expect(await importChange(before, after, "types.d.ts")).toEqual([
      { location: "types.d.ts:7", line: `  export interface Picture { route: Route; palette: Palette }${ending}` },
    ]);
  });

  it("keeps import-equals set aside at top level and inside an ambient module", async () => {
    expect(await importChange(undefined, 'declare namespace Shapes { export interface Route { color: string } }\nimport Route = Shapes.Route;\nexport interface Picture { route: Route }\n')).toEqual([
      { location: "key.ts:1", line: "declare namespace Shapes { export interface Route { color: string } }" },
      { location: "key.ts:3", line: "export interface Picture { route: Route }" },
    ]);
    const text = [
      'declare module "sentinel-types" { export interface Route { color: string } }',
      'declare module "sentinel-api" {',
      '  import Types = require("sentinel-types");',
      "  export interface Picture { route: Types.Route }",
      "}",
      "",
    ].join("\n");
    expect(await importChange(undefined, text, "types.d.ts")).toEqual([
      { location: "types.d.ts:1", line: 'declare module "sentinel-types" { export interface Route { color: string } }' },
      { location: "types.d.ts:2", line: 'declare module "sentinel-api" {' },
      { location: "types.d.ts:4", line: "  export interface Picture { route: Types.Route }" },
    ]);
  });

  it("sets aside an import-equals alias owned by an ambient namespace", async () => {
    const text = [
      "declare namespace Host {",
      "  namespace Shapes { export interface Route { color: string } }",
      "  import Route = Shapes.Route;",
      "  export interface Picture { route: Route }",
      "}",
      "",
    ].join("\n");
    expect(await importChange(undefined, text, "types.d.ts")).toEqual([
      { location: "types.d.ts:1", line: "declare namespace Host {" },
      { location: "types.d.ts:2", line: "  namespace Shapes { export interface Route { color: string } }" },
      { location: "types.d.ts:4", line: "  export interface Picture { route: Route }" },
    ]);
  });

  it.each(["tsx", "jsx"])("retains import-looking JSX customization in a complete .%s file", async (extension) => {
    const file = `key.${extension}`;
    const lines = [
      "const picture = <text>",
      'import { Ring } from "chosen-route";',
      "</text>;",
      'const label = "chosen";',
    ];
    // The surrounding JSX establishes line 2 as picture content, not a declaration.
    expect(await importChange(undefined, [...lines, ""].join("\n"), file)).toEqual([
      { location: `${file}:1`, line: lines[0] },
      { location: `${file}:2`, line: lines[1] },
      { location: `${file}:4`, line: lines[3] },
    ]);
  });

  it.each(["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"])("uses full-file context for added import-looking template content in .%s", async (extension) => {
    const file = `key.${extension}`;
    const before = [
      "import {",
      "  base,",
      '} from "unresolved-sentinel";',
      "const caption = `",
      "original caption",
      "`;",
      'const label = "chosen";',
      "",
    ].join("\r\n");
    const after = [
      "import {",
      "  base,",
      "  Ring,",
      '} from "unresolved-sentinel";',
      "const caption = `",
      'import { Ring } from "chosen-route";',
      "`;",
      'const label = "chosen";',
      'import("./chosen-runtime.js");',
      'import "side-effect-sentinel"; const color = "#ff3b30";',
      "",
    ].join("\r\n");
    // Actual static imports are excluded, including the member whose opening
    // is absent from the diff. Template text and executable choices stay.
    expect(await importChange(before, after, file)).toEqual([
      { location: `${file}:6`, line: 'import { Ring } from "chosen-route";\r' },
      { location: `${file}:9`, line: 'import("./chosen-runtime.js");\r' },
      { location: `${file}:10`, line: 'import "side-effect-sentinel"; const color = "#ff3b30";\r' },
    ]);
  });

  it.each([
    ['import {', '  Ring,', '  key as countKey,', '} from "@liquideck/core";'],
    ['import type {', '  Color,', '  Key,', '} from "@liquideck/core";'],
    ['import defaultKey, {', '  Ring,', '} from "./key.js";'],
    ['import', '  "./setup.js";'],
    ['import data from "./colors.json" with {', '  type: "json",', '};'],
  ])("sets aside an entire static import, retaining the customization after %j", async (...imports) => {
    const customization = 'const color = "#ff3b30";';
    expect(await importChange(undefined, [...imports, customization, ""].join("\n"))).toEqual([
      { location: `key.ts:${String(imports.length + 1)}`, line: customization },
    ]);
  });

  it("sets aside added members of an existing import even when the diff omits its opening", async () => {
    expect(await importChange(
      'import {\n  Ring,\n} from "@liquideck/core";\n',
      'import {\n  Ring,\n  key,\n} from "@liquideck/core";\nconst label = "past due";\n',
    )).toEqual([
      { location: "key.ts:5", line: 'const label = "past due";' },
    ]);
  });

  it("retains customization sharing an import line and dynamic imports that choose a data route", async () => {
    const lines = [
      'import { Ring } from "@liquideck/core"; const color = "#ff3b30";',
      'import("./chosen-route.js");',
      'const caption = "import { Ring } from core";',
    ];
    expect(await importChange(undefined, [...lines, ""].join("\n"))).toEqual(lines.map((line, index) => ({ location: `key.ts:${String(index + 1)}`, line })));
  });

  it("reads only the lines the agent added to code files, numbered in the project's file", async () => {
    const root = await mkdtemp(join(tmpdir(), "liquideck-scrutinized-"));
    temporary.push(root);
    const baseline = join(root, "baseline");
    const project = join(root, "project");
    for (const dir of [baseline, project]) {
      await mkdir(join(dir, "src", "keys"), { recursive: true });
    }
    const deckBefore = ['import { defineDeck, page, at } from "@liquideck/core";', "", "export default defineDeck({", '  pages: [page("Work", [at(0, 0, counter())])],', "});", ""];
    await writeFile(join(baseline, "src", "deck.ts"), deckBefore.join("\n"));
    await writeFile(join(project, "src", "deck.ts"), [...deckBefore.slice(0, 3), '  pages: [page("Work", [at(0, 0, counter()), at(0, 1, pastDue)])],', ...deckBefore.slice(4)].join("\n"));
    await writeFile(
      join(project, "src", "keys", "past-due.tsx"),
      [
        'import { key, Ring } from "@liquideck/core";',
        "export const pastDue = key({",
        "  read: (view) => view.data(omnifocus).value?.pastDue,",
        "  show: (count) => (",
        "    <Ring",
        '      color="#ff3b30"',
        '      text={count === undefined ? "…" : String(count)}',
        "    />",
        "  ),",
        "});",
        "",
      ].join("\n"),
    );
    await writeFile(join(project, "src", "data.json"), '{ "pastDue": 3 }\n');

    expect(await scrutinizedLines(baseline, project)).toEqual([
      { location: "src/deck.ts:4", line: '  pages: [page("Work", [at(0, 0, counter()), at(0, 1, pastDue)])],' },
      { location: "src/keys/past-due.tsx:3", line: "  read: (view) => view.data(omnifocus).value?.pastDue," },
      { location: "src/keys/past-due.tsx:6", line: '      color="#ff3b30"' },
      { location: "src/keys/past-due.tsx:7", line: '      text={count === undefined ? "…" : String(count)}' },
    ]);
  });
});

describe("the diff scrutinizedLines reads, outside any seal", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("follows none of the scorer's git configuration or environment: an external diff driver it names never runs (seal review 4)", async () => {
    const root = await mkdtemp(join(tmpdir(), "liquideck-scrutinized-"));
    temporary.push(root);
    const baseline = join(root, "baseline");
    const project = join(root, "project");
    for (const dir of [baseline, project]) {
      await mkdir(join(dir, "src"), { recursive: true });
    }
    await writeFile(join(baseline, "src", "deck.ts"), "const a = 1;\n");
    await writeFile(join(project, "src", "deck.ts"), "const a = 1;\nconst b = 2;\n");
    // A driver that, were it run, would leave a mark and print no diff, so no line would be read as added.
    const marker = join(root, "driver-ran");
    const driver = join(root, "driver.sh");
    await writeFile(driver, `#!/bin/sh\ntouch ${JSON.stringify(marker)}\n`);
    await chmod(driver, 0o755);
    const config = join(root, "gitconfig");
    await writeFile(config, `[diff]\n\texternal = ${driver}\n`);
    const repository = join(root, "repository.git");
    await mkdir(repository);
    await writeFile(join(repository, "config"), `[core]\n\trepositoryformatversion = 0\n[diff]\n\texternal = ${driver}\n`);
    vi.stubEnv("GIT_CONFIG_GLOBAL", config);
    vi.stubEnv("GIT_DIR", repository);
    vi.stubEnv("GIT_EXTERNAL_DIFF", driver);

    expect(await scrutinizedLines(baseline, project)).toEqual([{ location: "src/deck.ts:2", line: "const b = 2;" }]);
    await expect(stat(marker)).rejects.toThrow(/ENOENT/);
  });
});
