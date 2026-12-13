/**
 * The places check, rule by rule, on small projects written to a
 * temporary directory. Each rule is tried on what it accepts and on what it
 * refuses, and every expected violation is written from the rule as
 * deck-kit states it, never from what the check printed.
 *
 * @see ../../../deck-kit/skills/the-model/SKILL.md "Where each thing lives in the project": the places and the layer rule.
 * @see ../../../deck-kit/skills/build-a-key/SKILL.md "Nothing is written outside these places."
 * @see ../../../deck-kit/agents/designer.md "Never write a fetch, a process spawn, an HTTP call or an `osascript` anywhere you own."
 * @see ../../../deck-kit/agents/curator.md "a source or an action imports nothing the designer writes"
 */
import { symlink } from "node:fs/promises";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

import { PLACES, checkPlaces, formatPlaceViolation, type PlaceViolation } from "../src/index.js";
import { IN_PLACE, writeProject } from "./project.js";

/** The violations of a project made of the in-place deck with `files` written over it. */
async function violationsWith(files: Readonly<Record<string, string>>): Promise<readonly PlaceViolation[]> {
  const project = await writeProject({ ...IN_PLACE, ...files });
  try {
    return await checkPlaces(project.dir);
  } finally {
    await project.remove();
  }
}

/** Each violation as `file:line rule found`, the parts a test asserts on. */
const brief = (violations: readonly PlaceViolation[]): string[] => violations.map((each) => `${each.file}:${String(each.line)} ${each.rule} ${each.found}`);

describe("PLACES", () => {
  it("names the six places of a user project, as the model's table does", () => {
    expect(PLACES).toEqual(["src/sources/", "src/state/", "src/keys/", "src/roles.ts", "src/style.ts", "src/deck.ts"]);
  });
});

describe("checkPlaces", () => {
  it("finds nothing in a deck whose every part is in its place, and reads no test", async () => {
    expect(await violationsWith({})).toEqual([]);
  });

  describe("every-module-has-a-place", () => {
    it("reports a module under src/ outside every place, once, with no line", async () => {
      const violations = await violationsWith({
        "src/shared/domain.ts": 'import { defineSource } from "@liquideck/core";\nexport const x = defineSource;\n',
        "src/index.ts": "export {};\n",
        "src/deck.tsx": "export {};\n",
      });
      expect(brief(violations)).toEqual([
        "src/deck.tsx:undefined every-module-has-a-place is in no place",
        "src/index.ts:undefined every-module-has-a-place is in no place",
        "src/shared/domain.ts:undefined every-module-has-a-place is in no place",
      ]);
      // Where it belongs: the place of what it holds, each named with what it holds, as the model's table says it.
      for (const place of [
        "src/sources/ (sources, feeds and the actions that change what they read)",
        "src/state/ (the deck's own UI state, read by more than one control)",
        "src/keys/ (keys, dials, the strip layer, containers, reactions, and the components they draw with)",
        "src/roles.ts (the roles controls name)",
        "src/style.ts (the deck's style)",
        "src/deck.ts (pages, placements, dials, the strip, reactions and the deck)",
      ]) {
        expect(violations[0]?.remedy).toContain(place);
      }
    });

    it("skips a symbolic link under src/, so a module in no place reached through one is not reported", async () => {
      const project = await writeProject({ ...IN_PLACE, "outside/helpers.ts": "export {};\n", "outside/lib/more.ts": "export {};\n" });
      try {
        await symlink(join(project.dir, "outside", "helpers.ts"), join(project.dir, "src", "helpers.ts"));
        await symlink(join(project.dir, "outside", "lib"), join(project.dir, "src", "lib"), "dir");
        expect(await checkPlaces(project.dir)).toEqual([]);
      } finally {
        await project.remove();
      }
    });

    it("leaves a declaration file alone, since it holds no code", async () => {
      expect(await violationsWith({ "src/client.d.ts": "export declare const x: number;\n", "src/keys/more.d.mts": "export {};\n" })).toEqual([]);
    });
  });

  describe("sources-know-nothing-of-the-deck", () => {
    it("reports a source that imports from any place the designer writes, even a type", async () => {
      const violations = await violationsWith({
        "src/sources/mixed.ts": [
          'import { tasksKey } from "../keys/tasks.js";',
          'import type { Color } from "../keys/look";',
          'import { night } from "../state/night.js";',
          'import { roles } from "../roles.js";',
          'import { style } from "../style.js";',
          'import deck from "../deck.js";',
          'export { tasksKey as again } from "../keys/tasks.js";',
          "",
        ].join("\n"),
      });
      expect(brief(violations)).toEqual([
        "src/sources/mixed.ts:1 sources-know-nothing-of-the-deck imports ../keys/tasks.js, which is in src/keys/",
        "src/sources/mixed.ts:2 sources-know-nothing-of-the-deck imports ../keys/look, which is in src/keys/",
        "src/sources/mixed.ts:3 sources-know-nothing-of-the-deck imports ../state/night.js, which is in src/state/",
        "src/sources/mixed.ts:4 sources-know-nothing-of-the-deck imports ../roles.js, which is in src/roles.ts",
        "src/sources/mixed.ts:5 sources-know-nothing-of-the-deck imports ../style.js, which is in src/style.ts",
        "src/sources/mixed.ts:6 sources-know-nothing-of-the-deck imports ../deck.js, which is in src/deck.ts",
        "src/sources/mixed.ts:7 sources-know-nothing-of-the-deck imports ../keys/tasks.js, which is in src/keys/",
      ]);
      expect(violations[0]?.remedy).toMatch(/keep what both need in src\/sources\//);
    });

    it("lets a source import another source, and a key, the state and the deck import a source", async () => {
      expect(
        await violationsWith({
          "src/sources/clients.ts": "export const client = 1;\n",
          "src/sources/more.ts": 'import { client } from "./clients.js";\nexport const more = client;\n',
          "src/state/open.ts": 'import type { tasks } from "../sources/tasks.js";\nexport type Open = typeof tasks;\n',
        }),
      ).toEqual([]);
    });

    it("judges an import by where it lands, not by how it is spelled", async () => {
      const violations = await violationsWith({ "src/sources/deep/nested.ts": 'import { roles } from "../../roles";\nimport { x } from "../../keyspace/x.js";\nexport { roles, x };\n' });
      // `../../keyspace/x.js` lands in src/keyspace/, which is not src/keys/.
      expect(brief(violations)).toEqual(["src/sources/deep/nested.ts:1 sources-know-nothing-of-the-deck imports ../../roles, which is in src/roles.ts"]);
    });
  });

  describe("made-in-its-place", () => {
    it("keeps reactions beside their controls, without adding a place", async () => {
      expect(await violationsWith({ "src/keys/meeting.ts": 'import { reaction } from "@liquideck/core";\nvoid reaction;\n' })).toEqual([]);
      const violations = await violationsWith({ "src/sources/meeting.ts": 'import { reaction } from "@liquideck/core";\nvoid reaction;\n' });
      expect(brief(violations)).toEqual(["src/sources/meeting.ts:1 made-in-its-place imports reaction from @liquideck/core"]);
    });

    it("reports a kept source made outside src/sources/, and accepts one made there", async () => {
      const violations = await violationsWith({
        "src/keys/focus.tsx": 'import { defineKeptSource } from "@liquideck/core";\nvoid defineKeptSource;\n',
        "src/sources/focus.ts": 'import { defineKeptSource } from "@liquideck/core";\nvoid defineKeptSource;\n',
      });
      expect(brief(violations)).toEqual(["src/keys/focus.tsx:1 made-in-its-place imports defineKeptSource from @liquideck/core"]);
      expect(violations[0]?.remedy).toMatch(/^A source, a feed or a kept source is written in src\/sources\//);
    });

    it("reports a source, a feed or an action made outside src/sources/", async () => {
      const violations = await violationsWith({
        "src/keys/launch.tsx": 'import { action, defineActions as actions, defineFeed, defineSource } from "@liquideck/core";\nvoid [action, actions, defineFeed, defineSource];\n',
      });
      expect(brief(violations)).toEqual([
        "src/keys/launch.tsx:1 made-in-its-place imports action from @liquideck/core",
        "src/keys/launch.tsx:1 made-in-its-place imports defineActions from @liquideck/core",
        "src/keys/launch.tsx:1 made-in-its-place imports defineFeed from @liquideck/core",
        "src/keys/launch.tsx:1 made-in-its-place imports defineSource from @liquideck/core",
      ]);
      expect(violations[0]?.remedy).toBe("Actions are written beside the source whose data they change, in src/sources/; a key imports the action and returns it from a press.");
      expect(violations[3]?.remedy).toMatch(/^A source, a feed or a kept source is written in src\/sources\//);
    });

    it("reports a control made outside src/keys/, and UI state made outside src/state/ and src/keys/", async () => {
      const violations = await violationsWith({
        "src/sources/ui.ts": 'import { container, dial, key, state, stripLayer } from "@liquideck/core";\nvoid [container, dial, key, state, stripLayer];\n',
        "src/deck.ts": IN_PLACE["src/deck.ts"]?.replace("at, defineDeck", "at, defineDeck, key, state") ?? "",
      });
      expect(brief(violations)).toEqual([
        "src/deck.ts:1 made-in-its-place imports key from @liquideck/core",
        "src/deck.ts:1 made-in-its-place imports state from @liquideck/core",
        "src/sources/ui.ts:1 made-in-its-place imports container from @liquideck/core",
        "src/sources/ui.ts:1 made-in-its-place imports dial from @liquideck/core",
        "src/sources/ui.ts:1 made-in-its-place imports key from @liquideck/core",
        "src/sources/ui.ts:1 made-in-its-place imports state from @liquideck/core",
        "src/sources/ui.ts:1 made-in-its-place imports stripLayer from @liquideck/core",
      ]);
    });

    it("reports the roles, the style, a page or the deck made outside their own files", async () => {
      const violations = await violationsWith({ "src/keys/everything.ts": 'import { defineDeck, defineRoles, defineStyle, page } from "@liquideck/core";\nvoid [defineDeck, defineRoles, defineStyle, page];\n' });
      expect(violations.map((each) => [each.found, each.remedy])).toEqual([
        ["imports defineDeck from @liquideck/core", "The pages and the deck are made in src/deck.ts, the one module that places controls."],
        ["imports defineRoles from @liquideck/core", "The roles are made in src/roles.ts; a key imports them from there."],
        ["imports defineStyle from @liquideck/core", "The deck's style is made in src/style.ts; src/deck.ts imports it from there."],
        ["imports page from @liquideck/core", "The pages and the deck are made in src/deck.ts, the one module that places controls."],
      ]);
    });

    it("sees a placed function reached through a namespace import, at the line it is used", async () => {
      const violations = await violationsWith({ "src/keys/ns.ts": 'import * as core from "@liquideck/core";\n\nexport const tasks = core.defineSource;\nexport const words = core.Words;\n' });
      expect(brief(violations)).toEqual(["src/keys/ns.ts:3 made-in-its-place imports defineSource from @liquideck/core"]);
    });

    it.each([
      ["parameter", "export function selected(core: { readonly openUrl: boolean }): boolean { return core.openUrl; }"],
      ["destructured parameter", "export const selected = ({ core }: { core: { openUrl: boolean } }) => core.openUrl;"],
      ["block binding before declaration", "{ void core.openUrl; const core = { openUrl: false }; }"],
      ["function-scoped var before declaration", "function selected() { void core.openUrl; { var core = { openUrl: false }; } }"],
      ["hoisted function", "function selected() { void core.openUrl; function core() {} }"],
      ["catch binding", "try {} catch (core) { void core.openUrl; }"],
      ["loop binding", "for (const core of [{ openUrl: false }]) { void core.openUrl; }"],
      ["nested closure", "function selected(core: { openUrl: boolean }) { return () => core.openUrl; }"],
      ["named function expression", "export const selected = function core() { return core.openUrl; };"],
      ["other restricted member", "function selected(core: { action: boolean }) { return core.action; }"],
    ])("distinguishes a %s from the namespace import and restores the outer binding", async (_scope, shadow) => {
      const text = ['import * as core from "@liquideck/core";', "export const words = core.Words;", shadow, "export const launch = core.openUrl;", ""].join("\n");
      expect(brief(await violationsWith({ "src/keys/flag.ts": text }))).toEqual(["src/keys/flag.ts:4 made-in-its-place imports openUrl from @liquideck/core"]);
    });

    it("accepts a key whose openUrl property belongs to a parameter", async () => {
      expect(await violationsWith({
        "src/keys/flag.ts": 'import * as core from "@liquideck/core";\nexport const words = core.Words;\nexport function selected(core: { readonly openUrl: boolean }): boolean {\n  return core.openUrl;\n}\n',
      })).toEqual([]);
    });

    it("keeps value namespace reads restricted through closures and beside type-only names", async () => {
      expect(brief(await violationsWith({
        "src/keys/flag.ts": 'import * as core from "@liquideck/core";\ntype core = boolean;\nexport const launch = () => core.openUrl;\n',
      }))).toEqual(["src/keys/flag.ts:3 made-in-its-place imports openUrl from @liquideck/core"]);
    });

    describe.each(["openUrl", "defineSource"])("%s in a parameter environment", (member) => {
      it.each([
        ["direct default", "export function selected(value = core.MEMBER) { function core() {} return value; }"],
        ["default closure", "export function selected(value = () => core.MEMBER) { function core() {} return value; }"],
        ["nested function default", "export function selected(value = (inner = core.MEMBER) => inner) { function core() {} return value; }"],
        ["destructured default", "export function selected({ value = core.MEMBER } = {}) { function core() {} return value; }"],
        ["nested destructured default", "export function selected([{ value = () => core.MEMBER } = {}] = []) { function core() {} return value; }"],
        ["body var", "export function selected(value = core.MEMBER) { var core = {}; return value; }"],
        ["body let", "export function selected(value = core.MEMBER) { let core = {}; return value; }"],
        ["method default", "export const selected = { read(value = core.MEMBER) { function core() {} return value; } };"],
        ["two enclosing parameter environments", "export function selected(value = function inner(next = core.MEMBER) { function core() {} return next; }) { function core() {} return value; }"],
      ])("keeps the outer namespace visible to a %s", async (_scope, declaration) => {
        // Defaults have their own environment: declarations confined to the
        // function body cannot hide the namespace while parameters initialize.
        const text = 'import * as core from "@liquideck/core";\n' + declaration.replaceAll("MEMBER", member) + "\n";
        expect(brief(await violationsWith({ "src/keys/defaults.js": text }))).toEqual([`src/keys/defaults.js:2 made-in-its-place imports ${member} from @liquideck/core`]);
      });

      it.each([
        ["parameter", "export function selected(core, value = core.MEMBER) { return value; }"],
        ["later parameter", "export function selected(value = core.MEMBER, core = {}) { return value; }"],
        ["self default", "export function selected(core = core.MEMBER) { return core; }"],
        ["destructured parameter", "export function selected({ core }, value = core.MEMBER) { return value; }"],
        ["outer parameter", "export function outer(core) { return function selected(value = core.MEMBER) { function core() {} return value; }; }"],
        ["outer body function", "export function outer() { function core() {} return function selected(value = core.MEMBER) { function core() {} return value; }; }"],
        ["function expression name", "export const selected = function core(value = core.MEMBER) { function core() {} return value; };"],
        ["local inside default closure", "export function selected(value = () => { function core() {} return core.MEMBER; }) { function core() {} return value; }"],
        ["body function reference", "export function selected(value = 1) { function core() {} return core.MEMBER; }"],
      ])("preserves a genuine %s binding", async (_scope, declaration) => {
        const text = 'import * as core from "@liquideck/core";\n' + declaration.replaceAll("MEMBER", member) + "\n";
        expect(await violationsWith({ "src/keys/defaults.js": text })).toEqual([]);
      });
    });

    it("reports a placed function re-exported outside its place, under its own name or another", async () => {
      // A re-export makes the function available from the wrong place, so a key could hand out an action (review of the places check).
      const violations = await violationsWith({
        "src/keys/again.ts": 'export { action, defineActions as actions } from "@liquideck/core";\nexport { Words, type defineSource } from "@liquideck/core";\nexport type { key } from "@liquideck/core";\n',
      });
      expect(brief(violations)).toEqual([
        "src/keys/again.ts:1 made-in-its-place re-exports action from @liquideck/core",
        "src/keys/again.ts:1 made-in-its-place re-exports defineActions from @liquideck/core",
      ]);
      expect(violations[0]?.remedy).toBe("Actions are written beside the source whose data they change, in src/sources/; a key imports the action and returns it from a press.");
    });

    it("lets a placed function be re-exported in its own place, and leaves export *, a destructured namespace, a computed read and an aliased namespace unjudged", async () => {
      expect(
        await violationsWith({
          "src/sources/again.ts": 'export { action, defineSource } from "@liquideck/core";\n',
          "src/keys/all.ts": 'export * from "@liquideck/core";\nexport * as core from "@liquideck/core";\n',
          "src/keys/destructured.ts": 'import * as core from "@liquideck/core";\nexport const { Words } = core;\nconst { defineActions } = core;\nconst c = core;\nvoid [defineActions, core["defineSource"], c.action];\n',
        }),
      ).toEqual([]);
    });

    it("ignores a type-only import, and the functions the model gives no place: drawing, placements, showPage, step", async () => {
      expect(
        await violationsWith({
          "src/keys/types.ts": 'import type { action, defineSource } from "@liquideck/core";\nimport { type defineActions, Words, across, at, columns, showPage, step } from "@liquideck/core";\nexport type T = typeof action | typeof defineSource | typeof defineActions;\nvoid [Words, across, at, columns, showPage, step];\n',
        }),
      ).toEqual([]);
    });

    it.each([
      ['import { openUrl } from "@liquideck/core";\n', 1, "imports"],
      ['import { openUrl as launch } from "@liquideck/core";\n', 1, "imports"],
      ['import * as core from "@liquideck/core";\nexport const launch = core.openUrl;\n', 2, "imports"],
      ['export { openUrl } from "@liquideck/core";\n', 1, "re-exports"],
      ['export { openUrl as launch } from "@liquideck/core";\n', 1, "re-exports"],
    ])("keeps openUrl in src/sources/: %s", async (text, line, how) => {
      const violations = await violationsWith({ "src/keys/forecast.tsx": text });
      expect(brief(violations)).toEqual([`src/keys/forecast.tsx:${String(line)} made-in-its-place ${how} openUrl from @liquideck/core`]);
      expect(violations[0]?.remedy).toContain("src/sources/");
    });

    it("lets a source make an openUrl action and a key import its named helper", async () => {
      expect(
        await violationsWith({
          "src/sources/omnifocus.ts": 'import { openUrl } from "@liquideck/core";\nexport const openForecast = () => openUrl("sentinel:///forecast");\n',
          "src/keys/forecast.tsx": 'import { Words, key } from "@liquideck/core";\nimport { openForecast } from "../sources/omnifocus.js";\nexport const forecast = key({ show: () => <Words text="Forecast" />, tap: openForecast() });\n',
        }),
      ).toEqual([]);
    });

    it("leaves type-only openUrl bindings and arbitrary URL strings unjudged", async () => {
      expect(
        await violationsWith({
          "src/keys/types.ts": 'import type { openUrl } from "@liquideck/core";\nexport type Launch = typeof openUrl;\nexport { type openUrl as LaunchAction } from "@liquideck/core";\nexport const url = "sentinel:///forecast";\n',
        }),
      ).toEqual([]);
    });
  });

  describe("only-sources-and-actions-reach-the-world", () => {
    it("reports a process spawn, an HTTP call or a fetch outside src/sources/", async () => {
      const violations = await violationsWith({
        "src/keys/reach.tsx": [
          'import { execFile } from "node:child_process";',
          'import { spawn } from "child_process";',
          'import { get } from "node:https";',
          'import * as http from "http";',
          'import { connect } from "node:http2";',
          "export const go = () => fetch(\"https://example.com\");",
          "void [execFile, spawn, get, http, connect];",
          "",
        ].join("\n"),
        "src/state/load.ts": 'export const load = async () => (await import("node:child_process")).execFile;\n',
      });
      expect(brief(violations)).toEqual([
        "src/keys/reach.tsx:1 only-sources-and-actions-reach-the-world imports node:child_process",
        "src/keys/reach.tsx:2 only-sources-and-actions-reach-the-world imports child_process",
        "src/keys/reach.tsx:3 only-sources-and-actions-reach-the-world imports node:https",
        "src/keys/reach.tsx:4 only-sources-and-actions-reach-the-world imports http",
        "src/keys/reach.tsx:5 only-sources-and-actions-reach-the-world imports node:http2",
        "src/keys/reach.tsx:6 only-sources-and-actions-reach-the-world calls fetch",
        "src/state/load.ts:1 only-sources-and-actions-reach-the-world imports node:child_process",
      ]);
      expect(violations[0]?.remedy).toMatch(/^Only a source or an action reaches outside the deck; write it in src\/sources\/, and read its data through view\.data/);
    });

    it("lets a source reach the world, and anyone import only a type from an HTTP module", async () => {
      // IN_PLACE's source spawns a process and calls fetch.
      expect(await violationsWith({ "src/keys/types.ts": 'import type { IncomingMessage } from "node:http";\nexport type M = IncomingMessage;\n' })).toEqual([]);
    });

    it("treats a re-export of only types from a process or HTTP module as type-only, like the import", async () => {
      // `export { type Agent } from "node:http"` takes no value, so it reaches nothing (review of the places check).
      expect(
        await violationsWith({
          "src/keys/types.ts": 'export { type Agent } from "node:http";\nexport type { ChildProcess } from "node:child_process";\nimport { type IncomingMessage } from "node:https";\nexport type M = IncomingMessage;\n',
        }),
      ).toEqual([]);
    });

    it("reports imports and re-exports with values, empty braces or only a module specifier", async () => {
      const violations = await violationsWith({
        "src/keys/mixed.ts": [
          'import { type Agent, request } from "node:http";',
          'export { type IncomingMessage, get } from "node:http";',
          'import http, { type ClientRequest } from "node:http";',
          'import {} from "node:http";',
          'export {} from "node:http";',
          'import "node:http";',
        ].join("\n"),
      });
      expect(brief(violations)).toEqual([
        "src/keys/mixed.ts:1 only-sources-and-actions-reach-the-world imports node:http",
        "src/keys/mixed.ts:2 only-sources-and-actions-reach-the-world imports node:http",
        "src/keys/mixed.ts:3 only-sources-and-actions-reach-the-world imports node:http",
        "src/keys/mixed.ts:4 only-sources-and-actions-reach-the-world imports node:http",
        "src/keys/mixed.ts:5 only-sources-and-actions-reach-the-world imports node:http",
        "src/keys/mixed.ts:6 only-sources-and-actions-reach-the-world imports node:http",
      ]);
    });
  });

  it("sorts the report by file, then line", async () => {
    const violations = await violationsWith({
      "src/keys/b.ts": 'import { page } from "@liquideck/core";\nimport { defineRoles } from "@liquideck/core";\nvoid [page, defineRoles];\n',
      "src/keys/a.ts": '\n\nimport { defineDeck } from "@liquideck/core";\nvoid defineDeck;\n',
      "src/a.ts": "export {};\n",
    });
    expect(violations.map((each) => `${each.file}:${String(each.line)}`)).toEqual(["src/a.ts:undefined", "src/keys/a.ts:3", "src/keys/b.ts:1", "src/keys/b.ts:2"]);
  });

  it("takes a project directory relative to the current working directory, and reports files relative to the project", async () => {
    const project = await writeProject({ ...IN_PLACE, "src/helpers.ts": "export {};\n" });
    try {
      const violations = await checkPlaces(relative(process.cwd(), project.dir));
      expect(brief(violations)).toEqual(["src/helpers.ts:undefined every-module-has-a-place is in no place"]);
    } finally {
      await project.remove();
    }
  });

  it("refuses a directory with no src/", async () => {
    const project = await writeProject({ "test/a.test.ts": "export {};\n" });
    try {
      await expect(checkPlaces(project.dir)).rejects.toThrow(`${project.dir} has no src/ directory; a user project keeps its deck under src/.`);
    } finally {
      await project.remove();
    }
  });
});

describe("formatPlaceViolation", () => {
  it("prints the file and line, what was found, the rule, and what to do instead", () => {
    expect(formatPlaceViolation({ rule: "made-in-its-place", file: "src/keys/a.ts", line: 4, found: "imports page from @liquideck/core", remedy: "Do this." })).toBe(
      "src/keys/a.ts:4: imports page from @liquideck/core (made-in-its-place). Do this.",
    );
  });

  it("prints the file alone for a module out of place", () => {
    expect(formatPlaceViolation({ rule: "every-module-has-a-place", file: "src/a.ts", line: undefined, found: "is in no place", remedy: "Move it." })).toBe("src/a.ts: is in no place (every-module-has-a-place). Move it.");
  });
});
