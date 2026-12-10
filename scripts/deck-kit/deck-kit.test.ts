/**
 * Tests for the deck-kit structural check.
 *
 * Each check is tried on small texts written here, for the thing it accepts
 * and the thing it refuses, and then the real plugin under `deck-kit/` is
 * read from disk and must come through with no finding. The official
 * validator is not run here: its presence depends on the machine.
 *
 * @see https://code.claude.com/docs/en/plugins-reference for the manifest fields.
 * @see https://code.claude.com/docs/en/plugin-marketplaces for the marketplace file.
 * @see https://code.claude.com/docs/en/sub-agents for subagent frontmatter (`name`, `description`, `tools`).
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  GUIDE_READERS,
  LAYER_PLACES,
  NEVER_HEADING,
  OWNS_HEADING,
  PLUGIN_DIR,
  READ_TOOLS,
  ROLES,
  checkAgent,
  checkExamplePlaces,
  checkGreyIsMarked,
  checkListDoesNotWait,
  checkManifest,
  checkMarketplace,
  checkNoMeasurementWords,
  checkOneWayToWait,
  checkPlugin,
  checkQuotes,
  checkReaderTools,
  checkReferences,
  checkRole,
  checkRoleTools,
  checkSkill,
  findReferences,
  formatReport,
  parseFrontmatter,
  readPlugin,
} from "./deck-kit.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

const problems = (findings: readonly { problem: string }[]): string[] => findings.map((finding) => finding.problem);

describe("parseFrontmatter", () => {
  it("reads key: value fields and the body", () => {
    const parsed = parseFrontmatter("---\nname: designer\ndescription: Designs keys.\n---\n\nBody here.\n");
    expect(parsed?.fields.get("name")).toBe("designer");
    expect(parsed?.fields.get("description")).toBe("Designs keys.");
    expect(parsed?.body.trim()).toBe("Body here.");
  });

  it("joins a YAML list into the key's value, the other spelling of `tools`", () => {
    const parsed = parseFrontmatter("---\nname: reader\ntools:\n  - Read\n  - Grep\n---\n");
    expect(parsed?.fields.get("tools")).toBe("Read, Grep");
  });

  it("is undefined when the file does not start with frontmatter or the block is not closed", () => {
    expect(parseFrontmatter("# No frontmatter\n")).toBeUndefined();
    expect(parseFrontmatter("---\nname: x\n")).toBeUndefined();
  });
});

describe("checkManifest", () => {
  const manifest = { name: "deck-kit", version: "0.1.0", description: "d", author: { name: "Mike North" } };

  it("accepts a manifest with the name, version, description and author", () => {
    expect(checkManifest(JSON.stringify(manifest))).toEqual([]);
  });

  it("refuses a missing file, invalid JSON, the wrong name, and a missing version, description or author", () => {
    expect(problems(checkManifest(undefined))).toEqual(["the plugin manifest is missing"]);
    expect(problems(checkManifest("{"))[0]).toMatch(/not valid JSON/);
    expect(problems(checkManifest(JSON.stringify({ ...manifest, name: "deckkit" })))).toEqual(['"name" must be "deck-kit"']);
    expect(problems(checkManifest(JSON.stringify({ name: "deck-kit" })))).toEqual(['"version" is missing', '"description" is missing', '"author.name" is missing']);
  });
});

describe("checkMarketplace", () => {
  const marketplace = { name: "liquideck", owner: { name: "Mike North" }, plugins: [{ name: "deck-kit", source: "./deck-kit" }] };

  it("accepts one entry named as the manifest is, sourced from the plugin's directory", () => {
    expect(checkMarketplace(JSON.stringify(marketplace))).toEqual([]);
  });

  it("refuses a missing owner, no deck-kit entry, two of them, and another source", () => {
    expect(problems(checkMarketplace(JSON.stringify({ ...marketplace, owner: {} })))).toEqual(['"owner.name" is missing']);
    expect(problems(checkMarketplace(JSON.stringify({ ...marketplace, plugins: [] })))).toEqual(['exactly one plugin entry must be named "deck-kit"; found 0']);
    expect(problems(checkMarketplace(JSON.stringify({ ...marketplace, plugins: [...marketplace.plugins, ...marketplace.plugins] })))[0]).toMatch(/found 2/);
    expect(problems(checkMarketplace(JSON.stringify({ ...marketplace, plugins: [{ name: "deck-kit", source: "./plugins/deck-kit" }] })))[0]).toMatch(/source must be "\.\/deck-kit"/);
  });
});

describe("checkAgent", () => {
  it("accepts a named, described agent with a body", () => {
    expect(checkAgent("deck-kit/agents/designer.md", "---\nname: designer\ndescription: Designs.\n---\nYou are the designer.\n")).toEqual([]);
  });

  it("refuses no frontmatter, a name that is not the file's, a colon, no description and no body", () => {
    expect(problems(checkAgent("deck-kit/agents/designer.md", "You are the designer.\n"))[0]).toMatch(/no frontmatter/);
    expect(problems(checkAgent("deck-kit/agents/designer.md", "---\nname: the-designer\ndescription: d\n---\nbody\n"))[0]).toMatch(/is "the-designer" but the file is "designer.md"/);
    expect(problems(checkAgent("deck-kit/agents/a:b.md", "---\nname: a:b\ndescription: d\n---\nbody\n"))[0]).toMatch(/must not contain `:`/);
    expect(problems(checkAgent("deck-kit/agents/designer.md", "---\nname: designer\n---\n"))).toEqual(["frontmatter has no `description`", "the agent has no body"]);
  });
});

describe("checkSkill", () => {
  it("accepts a SKILL.md named after its directory with a description and a body", () => {
    expect(checkSkill("deck-kit/skills/arc", "---\nname: arc\ndescription: The order.\n---\n# The arc\n")).toEqual([]);
  });

  it("refuses a missing SKILL.md and a name that is not the directory's", () => {
    expect(problems(checkSkill("deck-kit/skills/arc", undefined))).toEqual(["the skill directory has no SKILL.md"]);
    expect(problems(checkSkill("deck-kit/skills/arc", "---\nname: the-arc\ndescription: d\n---\nbody\n"))[0]).toMatch(/is "the-arc" but the directory is "arc"/);
  });
});

describe("checkRole", () => {
  const designer = ROLES[0];
  /** What the designer owns, as the model assigns it: the keys, the deck's UI state, the roles, the style and the deck. */
  const OWNED = "- `src/state/`\n- `src/keys/`\n- `src/roles.ts`\n- `src/style.ts`\n- `src/deck.ts`";
  const body = (owns: string, never: string): string => `Intro.\n\n${OWNS_HEADING}\n\n${owns}\n\n${NEVER_HEADING}\n\n${never}\n\n## Later\n\nsrc/sources/ mentioned again here is fine.\n`;

  it("accepts a role that names every place under the right heading", () => {
    expect(designer).toBeDefined();
    if (designer === undefined) {
      return;
    }
    expect(checkRole(designer, "f", body(OWNED, "- `src/sources/`"))).toEqual([]);
  });

  it("refuses a missing heading, an owned place left out, and a place under the wrong heading", () => {
    if (designer === undefined) {
      return;
    }
    expect(problems(checkRole(designer, "f", `${OWNS_HEADING}\n- src/keys/\n`))).toEqual([`no \`${NEVER_HEADING}\` section`]);
    expect(problems(checkRole(designer, "f", body(OWNED.replace("\n- `src/deck.ts`", ""), "- `src/sources/`")))).toEqual(["src/deck.ts is the designer's but is not named under `## Layers you own`"]);
    expect(problems(checkRole(designer, "f", body(`${OWNED}\n- \`src/sources/\``, "- `src/sources/`")))).toEqual(["src/sources/ is not the designer's but is named under `## Layers you own`"]);
  });

  it("covers every layer place between the two roles' lists", () => {
    for (const role of ROLES) {
      expect([...role.owns, ...role.never].sort()).toEqual([...LAYER_PLACES].sort());
    }
  });
});

describe("checkRoleTools", () => {
  const designer = ROLES[0];
  const curator = ROLES[1];
  const fields = (tools: string): ReadonlyMap<string, string> => new Map([["tools", tools]]);
  const CURATOR_TOOLS = "Read, Write, Edit, Grep, Glob, WebFetch, WebSearch, Bash(pnpm add:*), Bash(npm view:*), Bash(pnpm run check), Bash(pnpm test)";
  const DESIGNER_TOOLS = "Read, Write, Edit, Grep, Glob, WebFetch, WebSearch, Bash(pnpm run check), Bash(pnpm test), Bash(pnpm run push:deck), Bash(rm src/keys/counter.tsx), Bash(rm test/counter.test.tsx)";

  it("accepts the grants the arc asks of each role", () => {
    if (designer === undefined || curator === undefined) return;
    expect(checkRoleTools(curator, "f", fields(CURATOR_TOOLS))).toEqual([]);
    expect(checkRoleTools(designer, "f", fields(DESIGNER_TOOLS))).toEqual([]);
  });

  // The OmniFocus baseline: the curator could not install or run the check, so the lead carried the errors back.
  it("refuses a curator that cannot install a package or run the check", () => {
    if (curator === undefined) return;
    expect(problems(checkRoleTools(curator, "f", fields("Read, Write, Edit, Grep, Glob")))).toEqual([
      "the curator must have `WebFetch`; the arc asks it for work it could not do without it",
      "the curator must have `WebSearch`; the arc asks it for work it could not do without it",
      "the curator must have `Bash(pnpm add:*)`; the arc asks it for work it could not do without it",
      "the curator must have `Bash(npm view:*)`; the arc asks it for work it could not do without it",
      "the curator must have `Bash(pnpm run check)`; the arc asks it for work it could not do without it",
      "the curator must have `Bash(pnpm test)`; the arc asks it for work it could not do without it",
    ]);
  });

  it("refuses a designer that cannot research, push the finished change or remove the starter counter", () => {
    if (designer === undefined) return;
    expect(problems(checkRoleTools(designer, "f", fields("Read, Write, Edit, Grep, Glob, Bash(pnpm run check), Bash(pnpm test)")))).toEqual([
      "the designer must have `WebFetch`; the arc asks it for work it could not do without it",
      "the designer must have `WebSearch`; the arc asks it for work it could not do without it",
      "the designer must have `Bash(pnpm run push:deck)`; the arc asks it for work it could not do without it",
      "the designer must have `Bash(rm src/keys/counter.tsx)`; the arc asks it for work it could not do without it",
      "the designer must have `Bash(rm test/counter.test.tsx)`; the arc asks it for work it could not do without it",
    ]);
  });

  it("refuses an omitted allowlist, which inherits every tool", () => {
    if (curator === undefined) return;
    expect(problems(checkRoleTools(curator, "f", new Map()))[0]).toMatch(/must list `tools`/);
  });

  it("refuses the designer a way to install, fetch or run anything else", () => {
    if (designer === undefined) return;
    expect(problems(checkRoleTools(designer, "f", fields(`${DESIGNER_TOOLS}, Bash(pnpm add:*), Bash`)))).toEqual([
      expect.stringContaining('the designer may not have the tool "Bash(pnpm add:*)"'),
      expect.stringContaining('the designer may not have the tool "Bash"'),
    ]);
  });
});

describe("checkReaderTools", () => {
  it("accepts an allowlist within the read tools, in either spelling", () => {
    expect(checkReaderTools("f", new Map([["tools", "Read, Grep, Glob"]]))).toEqual([]);
    expect(checkReaderTools("f", new Map([["tools", '["Read", "Grep"]'.replace(/[[\]]/g, "")]]))).toEqual([]);
  });

  it("refuses no allowlist, a tool that runs things, and an allowlist without Read", () => {
    expect(problems(checkReaderTools("f", new Map()))[0]).toMatch(/must list `tools`/);
    expect(problems(checkReaderTools("f", new Map([["tools", "Read, Bash"]])))).toEqual([`the reader may not have the tool "Bash"; only ${READ_TOOLS.join(", ")}`]);
    expect(problems(checkReaderTools("f", new Map([["tools", "Grep"]])))).toEqual(["the reader must have `Read`"]);
  });
});

describe("references", () => {
  it("finds relative links and plugin-root paths, and ignores URLs and anchors", () => {
    const text = "[guide](../integrations/README.md) [site](https://example.com) [here](#anchor) ${CLAUDE_PLUGIN_ROOT}/skills/arc/SKILL.md";
    expect(findReferences("deck-kit/agents/curator.md", text).map((reference) => reference.resolved)).toEqual(["deck-kit/integrations/README.md", "deck-kit/skills/arc/SKILL.md"]);
  });

  it("refuses a link to a missing file and a guide reader that does not name the guide", () => {
    const markdown = new Map<string, string>([
      ["deck-kit/README.md", "[guide](integrations/README.md) [gone](missing.md)"],
      ["deck-kit/agents/curator.md", "No link to the guide here."],
      ["deck-kit/skills/research-before-proposing/SKILL.md", "${CLAUDE_PLUGIN_ROOT}/integrations/README.md"],
    ]);
    const exists = (path: string): boolean => path === "deck-kit/integrations/README.md";
    expect(checkReferences(markdown, exists)).toEqual([
      { file: "deck-kit/README.md", problem: 'the link "missing.md" resolves to deck-kit/missing.md, which does not exist' },
      { file: "deck-kit/agents/curator.md", problem: "does not link to the integrations guide (integrations/README.md)" },
    ]);
  });
});

describe("checkQuotes", () => {
  const SKILL = "deck-kit/skills/the-model/SKILL.md";
  const EXAMPLE = "deck-kit/examples/src/state/night.ts";
  const examples = new Map([[EXAMPLE, 'import { state } from "x";\n\nexport const night = state({\n  initial: false,\n});\n']]);
  const quoting = (block: string, link = "../../examples/src/state/night.ts", label = "src/state/night.ts"): Map<string, string> =>
    new Map([[SKILL, `Intro.\n\nFrom [\`${label}\`](${link}):\n\n\`\`\`ts\n${block}\n\`\`\`\n`]]);

  it("accepts a block whose lines appear in the example it links to, whole or in part, and shell commands", () => {
    expect(checkQuotes(quoting("export const night = state({\n  initial: false,\n});"), examples)).toEqual([]);
    expect(checkQuotes(new Map([[SKILL, "Run:\n\n```bash\npnpm run check\n```\n\n```\nsome output\n```\n"]]), examples)).toEqual([]);
  });

  it("refuses a hand-written block, a block that differs from its example, and a link to another file", () => {
    expect(problems(checkQuotes(new Map([[SKILL, "Like this:\n\n```ts\nconst x = 1;\n```\n"]]), examples))[0]).toMatch(/is hand-written/);
    expect(problems(checkQuotes(quoting("export const night = state({\n  initial: true,\n});"), examples))[0]).toMatch(/is not a verbatim excerpt of src\/state\/night\.ts/);
    expect(problems(checkQuotes(quoting("x", "../../examples/src/state/day.ts"), examples))[0]).toMatch(/is not that example file/);
    expect(problems(checkQuotes(quoting("x", "../../examples/src/state/night.ts", "src/state/day.ts"), examples))[0]).toMatch(/is not that example file/);
  });
});

describe("checkNoMeasurementWords", () => {
  it("refuses a text that says an eval run exists, and names the line", () => {
    const found = checkNoMeasurementWords(new Map([["deck-kit/README.md", "Fine.\nIn an eval run the test data stands in.\n"]]));
    expect(problems(found)).toHaveLength(1);
    expect(problems(found)[0]).toMatch(/line 2/);
    expect(checkNoMeasurementWords(new Map([["deck-kit/a.md", "the project's evals"]]))).toHaveLength(1);
    expect(checkNoMeasurementWords(new Map([["deck-kit/a.md", "an Eval"]]))).toHaveLength(1);
  });

  it("lets through words that only contain it: evaluate, evaluateScript, evaluation", () => {
    expect(checkNoMeasurementWords(new Map([["deck-kit/a.md", "osascript evaluates an OmniJS script via evaluateScript; the evaluation of a clock"]]))).toEqual([]);
  });

  it("refuses an example file too", () => {
    expect(checkNoMeasurementWords(new Map([["deck-kit/examples/src/a.ts", "// eval mode only\n"]]))).toHaveLength(1);
  });

  it("refuses the other words a measurement is named by: scenario, persona and measurement, singular or plural", () => {
    for (const text of ["Each scenario starts here.", "the Scenarios", "a persona asks", "personas", "the measurement", "Measurements"]) {
      const found = checkNoMeasurementWords(new Map([["deck-kit/a.md", `Fine.\n${text}\n`]]));
      expect(problems(found), text).toHaveLength(1);
      expect(problems(found)[0], text).toMatch(/line 2/);
    }
  });

  it("lets through words that only contain them: measure, measured, personal", () => {
    expect(checkNoMeasurementWords(new Map([["deck-kit/a.md", "measure the title; a measured width; a personal key"]]))).toEqual([]);
  });
});

describe("checkGreyIsMarked", () => {
  it("refuses a grey text colour that does not say it is the example design's own, and names the line", () => {
    const found = checkGreyIsMarked(new Map([["deck-kit/examples/src/keys/a.tsx", 'const a = 1;\nword("Open", "#8e8e93");\n']]));
    expect(problems(found)).toHaveLength(1);
    expect(problems(found)[0]).toMatch(/line 2/);
  });

  it("accepts a grey marked on its line or the line before, and colours that are not grey", () => {
    const marked = '// Grey is this example design\'s own choice.\nword("Open", "#8e8e93");\nword("Done", "#34c759"); word("x", "#ffffff"); word("y", "#000000");\nword("Back", "#8e8e93"); // this example design\'s own grey\n';
    expect(checkGreyIsMarked(new Map([["deck-kit/examples/src/a.tsx", marked]]))).toEqual([]);
  });

  it("leaves a test's expected values to the source they test", () => {
    expect(checkGreyIsMarked(new Map([["deck-kit/examples/test/a.test.ts", 'color: "#8e8e93"']]))).toEqual([]);
  });
});

describe("checkListDoesNotWait", () => {
  it("refuses a list in order that does not say it does not wait, and names the line", () => {
    const found = checkListDoesNotWait(new Map([["deck-kit/skills/a/SKILL.md", "A press is an action, a list of them in order, or nothing.\n"]]));
    expect(problems(found)).toHaveLength(1);
    expect(problems(found)[0]).toMatch(/line 1/);
  });

  it("accepts a list in order whose paragraph says it does not wait, across lines", () => {
    const text = "- A press is an action, a list of them in order,\n  or nothing. A list starts each action and does not wait for the one before.\n- Next bullet.\n";
    expect(checkListDoesNotWait(new Map([["deck-kit/skills/a/SKILL.md", text]]))).toEqual([]);
  });

  it("does not take a later bullet's words for the same paragraph", () => {
    const text = "- one effect, a list in order, or nothing.\n- It does not wait for a thing.\n";
    expect(checkListDoesNotWait(new Map([["deck-kit/skills/a/SKILL.md", text]]))).toHaveLength(1);
  });
});

describe("what deck-kit teaches about text colour and a list of effects", () => {
  it("draw-a-key says the palette sets the colour of every text the design does not colour itself, and secondary text is never a colour the design did not name", async () => {
    const skill = (await readPlugin(ROOT)).markdown.get(`${PLUGIN_DIR}/skills/draw-a-key/SKILL.md`) ?? "";
    expect(skill).toMatch(/palette[^.]*colour of every text[^.]*does not colour itself/i);
    expect(skill).toMatch(/label, a smaller size or dimming/i);
  });

  it("build-a-key says a list of effects starts each and does not wait, and that a later step which must wait is the action's follow-on, given with whenWorked", async () => {
    const skill = (await readPlugin(ROOT)).markdown.get(`${PLUGIN_DIR}/skills/build-a-key/SKILL.md`) ?? "";
    expect(skill).toMatch(/does not wait for the one before/i);
    expect(skill).toMatch(/that action's follow-on, given with `whenWorked`/i);
  });

  it("teaches one way for a step to wait on a run: the follow-on, never a run that returns a message passed in its payload", async () => {
    const { markdown } = await readPlugin(ROOT);
    for (const skill of ["the-model", "build-a-key"]) {
      const text = markdown.get(`${PLUGIN_DIR}/skills/${skill}/SKILL.md`) ?? "";
      expect(text).toMatch(/whenWorked/);
    }
    expect(checkOneWayToWait(markdown)).toEqual([]);
  });
});

describe("checkOneWayToWait", () => {
  const skill = (text: string) => new Map([["deck-kit/skills/a/SKILL.md", text]]);

  it("refuses the run returning the follow-on, even when the sentence breaks across lines, and names the line", () => {
    const text = [
      "- What it resolves to is performed next, once the run has worked. That is how",
      "  an action chains one from another group, and how a step that must wait for",
      "  the run (ending a mode after a key press has worked) is done: a list of",
      "  effects in a press starts each without waiting, so the follow-on is returned",
      "  by the run.",
      "",
    ].join("\n");
    const found = checkOneWayToWait(skill(text));
    expect(problems(found)).toHaveLength(1);
    expect(problems(found)[0]).toMatch(/line 1/);
  });

  it("refuses a step that waits written as the first action's run returning it", () => {
    const text = "A step that must wait is not a later item of the list:\nthe first action's run returns the follow-on.\n";
    expect(checkOneWayToWait(skill(text))).toHaveLength(1);
  });

  it("refuses a message passed in an action's payload for its run to return, in other words", () => {
    expect(checkOneWayToWait(skill("To end a mode only once an action has worked, pass the mode's message in the action's\npayload and have its run return it.\n"))).toHaveLength(1);
    expect(checkOneWayToWait(skill("Give the action the message as its payload; the run resolves to it once it has worked.\n"))).toHaveLength(1);
  });

  it("refuses the route in its inflections and across an abbreviation", () => {
    expect(checkOneWayToWait(skill("Pass the message in the action's payload, the run returning it once worked.\n"))).toHaveLength(1);
    expect(checkOneWayToWait(skill("Put the message in the payload, the run resolving to it once worked.\n"))).toHaveLength(1);
    expect(checkOneWayToWait(skill("Pass the message in the payload, e.g. the run returns it.\n"))).toHaveLength(1);
    expect(checkOneWayToWait(skill("The follow-on, returned by the run, is performed next.\n"))).toHaveLength(1);
    expect(checkOneWayToWait(skill("Hand the run the message to send; once it has worked it returns that message.\n"))).toHaveLength(1);
    expect(checkOneWayToWait(skill("The run returns a message whose payload is the action.\n"))).toHaveLength(1);
  });

  it("advises whenWorked for the route it found", () => {
    const [finding] = checkOneWayToWait(skill("Give the action the message as its payload; the run resolves to it once it has worked.\n"));
    expect(finding?.problem).toMatch(/^line 1 teaches a run that returns a message the press passed in the action's payload; a step that waits for an action's run is that action's follow-on, given with `whenWorked`/);
    const [returned] = checkOneWayToWait(skill("A step that must wait is not a later item of the list:\nthe first action's run returns the follow-on.\n"));
    expect(returned?.problem).toMatch(/^line 1 teaches a run that returns the follow-on; a step that waits for an action's run is that action's follow-on, given with `whenWorked`/);
  });

  it("accepts a message handler that takes a payload and returns state, and a run that chains another group's action", () => {
    for (const sentence of [
      "A handler takes the state and a message's payload and returns the new state.",
      "A message carries a payload; its handler returns the next state.",
      "A message's handler is given the state and the message's payload, and returns the next state.",
      "A message's payload is what its handler returns as the new state.",
      "An action's run is given its payload and returns the effects to perform next, such as a message.",
      "An action's run resolves to a message of another state when it has worked.",
      "The run resolves to the step another group performs.",
      "A message goes in the action's payload, and its handler returns the next state.",
    ]) {
      expect(checkOneWayToWait(skill(`${sentence}\n`)), sentence).toEqual([]);
    }
  });

  it("reads a heading, and a bullet without a full stop, as ending a sentence", () => {
    expect(checkOneWayToWait(skill("## The run returns\nthe follow-on is given with whenWorked.\n"))).toEqual([]);
    expect(checkOneWayToWait(skill("- A message goes in the action's payload\n- The run returns its result.\n"))).toEqual([]);
  });

  it("leaves code out: a ~~~ fence and an indented block are not prose", () => {
    const route = "pass the message in the action's payload and have its run return it";
    expect(checkOneWayToWait(skill(`Some prose.\n\n~~~ts\n// ${route}\n~~~\n`))).toEqual([]);
    expect(checkOneWayToWait(skill(`Some prose.\n\n    // ${route}\n`))).toEqual([]);
    expect(checkOneWayToWait(skill(`Some prose.\n\n~~~ts\nconst a = 1;\n~~~\n\nThen ${route}.\n`))).toHaveLength(1);
  });

  it("is run by checkPlugin, so check:deck-kit refuses the route", async () => {
    const files = await readPlugin(ROOT);
    const markdown = new Map([...files.markdown, [`${PLUGIN_DIR}/skills/a/SKILL.md`, "Pass the mode's message in the action's payload and have its run return it.\n"]]);
    expect(problems(checkPlugin({ ...files, markdown })).some((problem) => problem.includes("whenWorked"))).toBe(true);
  });

  it("accepts the follow-on given with whenWorked, and a run whose result chains another group's action", () => {
    const text = [
      "- What it resolves to is performed next, once the run has worked. That is how",
      "  an action chains one from another group.",
      "",
      "The follow-on is performed once the run has worked, after what the run",
      "resolves to. A handler takes the state and a message, `{ now, payload }`, in.",
      "",
      "```tsx",
      "on: { choose: (_, { payload: id }: Message<string>) => id }, // returns the id",
      "```",
      "",
    ].join("\n");
    expect(checkOneWayToWait(skill(text))).toEqual([]);
  });
});

describe("checkExamplePlaces", () => {
  it("reports an example that breaks a rule of the places, on the example project", async () => {
    const root = await mkdtemp(join(tmpdir(), "deck-kit-places-"));
    try {
      await mkdir(join(root, PLUGIN_DIR, "examples", "src", "keys"), { recursive: true });
      await writeFile(join(root, PLUGIN_DIR, "examples", "src", "keys", "omnifocus.ts"), 'import { defineSource } from "@liquideck/core";\n\nexport const omnifocus = defineSource;\n');
      const findings = await checkExamplePlaces(root);
      expect(findings).toHaveLength(1);
      expect(findings[0]?.file).toBe(`${PLUGIN_DIR}/examples`);
      // A source is the curator's, in src/sources/ (the-model, "Where each thing lives in the project").
      expect(findings[0]?.problem).toMatch(/^src\/keys\/omnifocus\.ts:1: imports defineSource from @liquideck\/core \(made-in-its-place\)\. .*src\/sources\//);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("formatReport", () => {
  it("prints one line per finding and the official verdict", () => {
    expect(formatReport([{ file: "a", problem: "b" }], { status: "skipped", detail: "no claude" })).toEqual(["deck-kit: a: b", "deck-kit: skipped: no claude"]);
  });
});

describe("the real plugin", () => {
  it("is structurally sound, with the two roles, the reader and the eight skills", async () => {
    const files = await readPlugin(ROOT);
    expect(checkPlugin(files)).toEqual([]);
    expect(await checkExamplePlaces(ROOT)).toEqual([]);
    expect([...files.agents.keys()].sort()).toEqual([`${PLUGIN_DIR}/agents/curator.md`, `${PLUGIN_DIR}/agents/designer.md`, `${PLUGIN_DIR}/agents/reader.md`]);
    expect([...files.skills.keys()].map((dir) => dir.split("/").at(-1)).sort()).toEqual(["arc", "before-any-code", "build-a-key", "draw-a-key", "research-before-proposing", "start-a-project", "tell-the-user", "the-model"]);
    for (const reader of GUIDE_READERS) {
      expect(files.markdown.has(`${PLUGIN_DIR}/${reader}`)).toBe(true);
    }
  });
});
