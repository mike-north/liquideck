/**
 * The `liquideck-testing places` command, run the way a user project's
 * `check:places` script runs it: as a subprocess in the project's
 * directory, through the bin pnpm installed in a user project. In a project
 * in its places it prints one line and exits 0. With an action written in
 * a key it prints the file and line, the rule and where the action belongs,
 * then a count, and exits 1. Outside a user project it says so and exits 2,
 * and for anything but `places` it prints usage and exits 2. Needs the
 * package built, like every test that runs a workspace bin.
 *
 * @see ../../../deck-kit/skills/the-model/SKILL.md "Where each thing lives in the project".
 */
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { describe, expect, it } from "vitest";

import { IN_PLACE, writeProject } from "./project.js";

/** The bin pnpm links into a user project that depends on this package: the starter's. */
const BIN = fileURLToPath(new URL("../../../fixtures/counter-only/node_modules/.bin/liquideck-testing", import.meta.url));

const run = promisify(execFile);

/** The command's exit code and output, run inside `cwd`. */
async function places(cwd: string, args: readonly string[] = ["places"]): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await run(BIN, [...args], { cwd, encoding: "utf8" });
    return { code: 0, stdout, stderr };
  } catch (error: unknown) {
    const failed = error as { code?: unknown; stdout?: unknown; stderr?: unknown };
    return { code: typeof failed.code === "number" ? failed.code : -1, stdout: typeof failed.stdout === "string" ? failed.stdout : "", stderr: typeof failed.stderr === "string" ? failed.stderr : "" };
  }
}

describe("liquideck-testing places", () => {
  it("says so in one line and exits 0 when the project keeps to its places", async () => {
    const project = await writeProject(IN_PLACE);
    try {
      expect(await places(project.dir)).toEqual({ code: 0, stdout: "places: every module under src/ is in its place and no import crosses a rule between places.\n", stderr: "" });
    } finally {
      await project.remove();
    }
  });

  it("exits 0 when a parameter shadows a core namespace import", async () => {
    const project = await writeProject({
      ...IN_PLACE,
      "src/keys/flag.ts": 'import * as core from "@liquideck/core";\nexport const words = core.Words;\nexport function selected(core: { readonly openUrl: boolean }): boolean {\n  return core.openUrl;\n}\n',
    });
    try {
      const result = await places(project.dir);
      expect(result.code).toBe(0);
      expect(result.stderr).toBe("");
    } finally {
      await project.remove();
    }
  });

  it("rejects a core namespace member in a default parameter despite a same-named body function", async () => {
    const project = await writeProject({
      ...IN_PLACE,
      "src/keys/defaults.js": 'import * as core from "@liquideck/core";\nexport function selected(launch = core.openUrl) { function core() {} return launch; }\n',
    });
    try {
      const result = await places(project.dir);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("src/keys/defaults.js:2: imports openUrl from @liquideck/core (made-in-its-place)");
      expect(result.stderr).toContain("src/sources/");
    } finally {
      await project.remove();
    }
  });

  it("names the file, the line, the rule and where the thing belongs, and exits 1, when an action is written in a key", async () => {
    const project = await writeProject({
      ...IN_PLACE,
      "src/keys/launch.tsx": 'import { Words, key } from "@liquideck/core";\nimport { action } from "@liquideck/core";\n\nexport const launch = key({ show: () => <Words text="go" />, tap: action(async () => {})() });\n',
    });
    try {
      const result = await places(project.dir);
      expect(result.code).toBe(1);
      expect(result.stdout).toBe("");
      expect(result.stderr).toBe(
        [
          "places: src/keys/launch.tsx:2: imports action from @liquideck/core (made-in-its-place). Actions are written beside the source whose data they change, in src/sources/; a key imports the action and returns it from a press.",
          "places: 1 violation(s).",
          "",
        ].join("\n"),
      );
    } finally {
      await project.remove();
    }
  });

  it("reports a module in no place by its file alone, and a source that imports a key", async () => {
    const project = await writeProject({
      ...IN_PLACE,
      "src/helpers.ts": "export const one = 1;\n",
      "src/sources/look.ts": 'import { tasksKey } from "../keys/tasks.js";\nexport const look = tasksKey;\n',
    });
    try {
      const result = await places(project.dir);
      expect(result.code).toBe(1);
      const lines = result.stderr.trimEnd().split("\n");
      expect(lines).toHaveLength(3);
      expect(lines[0]).toMatch(/^places: src\/helpers\.ts: is in no place \(every-module-has-a-place\)\. Move it to the place of what it holds: src\/sources\//);
      expect(lines[1]).toMatch(/^places: src\/sources\/look\.ts:1: imports \.\.\/keys\/tasks\.js, which is in src\/keys\/ \(sources-know-nothing-of-the-deck\)\. /);
      expect(lines[2]).toBe("places: 2 violation(s).");
    } finally {
      await project.remove();
    }
  });

  it("says the directory is not a user project, and exits 2, when it has no src/", async () => {
    const project = await writeProject({ "README.md": "not a deck\n" });
    try {
      const result = await places(project.dir);
      expect(result.code).toBe(2);
      expect(result.stderr).toMatch(/^places: .* has no src\/ directory; a user project keeps its deck under src\/\.\n$/);
    } finally {
      await project.remove();
    }
  });

  it("prints usage and exits 2 for anything but `places`", async () => {
    const project = await writeProject(IN_PLACE);
    try {
      for (const args of [[], ["layers"], ["places", "src"]]) {
        const result = await places(project.dir, args);
        expect(result.code, args.join(" ")).toBe(2);
        expect(result.stderr, args.join(" ")).toMatch(/^Usage: liquideck-testing places\n/);
      }
    } finally {
      await project.remove();
    }
  });
});
