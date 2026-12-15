/**
 * Required teaching at the points where authors choose routes, propose a
 * design and read data. These checks protect distinctions that affect the
 * user's result; they do not prescribe a complete paragraph or its layout.
 */
import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

import { findReferences } from "./deck-kit.js";

/** Read prose with wrapped lines joined, so reflow does not change its contract. */
const prose = async (path: string): Promise<string> => (await readFile(new URL(`../../${path}`, import.meta.url), "utf8")).replace(/\s+/g, " ");

/** Select a heading's contents and subsections without treating code as a Markdown heading. */
function markdownSection(markdown: string, heading: string): string {
  const lines = markdown.split("\n");
  const start = lines.findIndex(line => line === heading);
  if (start < 0) throw new Error(`Missing section: ${heading}`);
  const level = heading.indexOf(" ");
  const following = lines.slice(start + 1);
  let fenced = false;
  const end = following.findIndex(line => {
    if (/^\s*```/.test(line)) { fenced = !fenced; return false; }
    if (fenced) return false;
    const match = /^(#{1,6})\s/.exec(line);
    return match !== null && (match[1]?.length ?? 0) <= level;
  });
  return following.slice(0, end < 0 ? undefined : end).join("\n").replace(/^\s*```[^\n]*$/gm, " ").replace(/\s+/g, " ").replace(/`([^`\n]*)`/g, "$1");
}

describe("motion timing", () => {
  it("teaches the moving-control limit and beat fallback", async () => {
    const text = await prose("deck-kit/skills/the-model/SKILL.md");
    expect(text).toMatch(/125 ms/);
    expect(text).toMatch(/(at most|up to) 33 moving (controls|keys and slices).{0,120}16 frames a second/i);
    expect(text).toMatch(/(more than 33|with more),? every moving picture moves on the beat/i);
    expect(text).toMatch(/strip layer counts as six/i);
    expect(text).not.toMatch(/15 frames a second/i);
  });
});

describe("finishing a change on an installed deck", () => {
  it("keeps delivery in the existing three-part user handoff", async () => {
    const text = await prose("deck-kit/skills/tell-the-user/SKILL.md");
    expect(text).toMatch(/## 1\. What was built.{0,1400}push:deck/);
    expect(text).toMatch(/## 2\. What it will ask the user to allow/);
    expect(text).toMatch(/## 3\. What is not possible/);
  });

  it.each(["deck-kit/agents/designer.md", "deck-kit/skills/tell-the-user/SKILL.md"])("requires green checks before the final push in %s", async (path) => {
    const text = await prose(path);
    expect(text).toMatch(/pnpm run check.{0,80}pnpm test.{0,100}green.{0,300}pnpm run push:deck/);
    expect(text).toMatch(/last step.{0,100}change/);
  });

  it("uses project evidence or asks, and never treats a packed build as an install", async () => {
    const text = await prose("deck-kit/skills/tell-the-user/SKILL.md");
    expect(text).toContain("dist/live/status.json");
    expect(text).toMatch(/user.{0,80}confirmed.{0,100}this project/i);
    expect(text).toMatch(/(pack|build:deck).{0,180}(not|never).{0,80}evidence/);
    expect(text).toMatch(/neither.{0,100}ask the user.{0,100}(guess|push)/i);
    expect(text).toMatch(/stale.{0,120}(not|never).{0,80}(running|success)/);
    expect(text).toMatch(/before the first install.{0,180}(do not|never).{0,40}push/i);
    expect(text).toMatch(/agent never installs/i);
  });

  it("hands off a project started in this conversation without asking an installation question", async () => {
    const text = await prose("deck-kit/skills/tell-the-user/SKILL.md");
    expect(text).toMatch(/project.{0,60}started in this conversation.{0,100}nothing.{0,100}user to install.{0,100}isn't installed/);
    expect(text).toMatch(/isn't installed.{0,100}do not push.{0,60}do not ask.{0,100}first-install handoff/i);
    expect(text).toMatch(/only for an existing project.{0,100}neither.{0,100}ask the user/i);
  });

  it("reports each CLI outcome without turning a refusal or silence into success", async () => {
    const text = await prose("deck-kit/skills/tell-the-user/SKILL.md");
    expect(text).toMatch(/Exit \*\*0\*\*.{0,220}only.{0,120}on the device/i);
    const refusal = /Exit \*\*1\*\*.*?(?=Exit \*\*2\*\*)/.exec(text)?.[0];
    expect(refusal).toMatch(/refused.*reason.*advice.*push prints/i);
    expect(refusal).toMatch(/give the user only the `open` command under \*\*Install recovery\*\*/i);
    expect(refusal).toMatch(/commands in (?:the )?diagnostic.{0,80}quoted text/i);
    expect(text).toMatch(/Exit \*\*2\*\*.{0,180}isn't confirmed running.{0,180}not be installed.{0,100}another project.{0,100}not be running/);
    expect(text).toMatch(/never.{0,60}success.{0,100}(retry|loop).{0,100}start/i);
  });

  it.each([
    "deck-kit/agents/designer.md",
    "deck-kit/skills/start-a-project/starter/README.md",
    "deck-kit/skills/tell-the-user/SKILL.md",
    "docs/process.md",
    "fixtures/counter-only/README.md",
  ])("limits exit 1 to the refusal and printed advice in %s", async path => {
    const text = await prose(path);
    expect(text).toMatch(/exit (?:\*\*)?1(?:\*\*)?.{0,50}refused/i);
    expect(text).toMatch(/follow the advice that `?push`? prints/i);
    expect(text).not.toMatch(/(?:old|previous) (?:working )?deck keeps running|exit (?:\*\*)?1(?:\*\*)? keeps the old deck running|a refused push preserves the old/i);
  });

  it("gives the orchestrating agent one retry for a PID-bearing exit 3", async () => {
    const text = await prose("deck-kit/skills/tell-the-user/SKILL.md");
    expect(text).toMatch(/exit (?:\*\*)?3(?:\*\*)?.{0,120}(another push|push holds).{0,100}claim.{0,50}left behind/i);
    expect(text).toMatch(/message.{0,60}busy with producer process <PID> \(pack or push\).{0,100}wait.{0,50}(ten|10)[ -]second.{0,80}ask.{0,60}(one more push|push once more)/i);
    expect(text).toMatch(/delivers only its own build/i);
    expect(text).toMatch(/exit 3.{0,60}again.{0,120}tell the user.{0,40}message/i);
    expect(text).toMatch(/claim recovery advice without.{0,60}PID.{0,120}tell the user.{0,40}message/i);
    expect(text).toMatch(/(never|do not).{0,30}remove.{0,40}\.push-claim/i);
    expect(text).not.toMatch(/if the named push is running/i);
  });

  it("links the exit 3 handoff to the full instructions", async () => {
    const text = await prose("deck-kit/README.md");
    expect(text).toMatch(/exit 3.{0,240}\[tell-the-user\]\(skills\/tell-the-user\/SKILL\.md\)/i);
    expect(text).toMatch(/other push delivers only its own build/i);
  });

  it("makes the designer hand the exit 3 message back to its caller", async () => {
    const text = await prose("deck-kit/agents/designer.md");
    const handoff = /For exit 3,.*?Only exit 0/i.exec(text)?.[0];
    expect(handoff).toBeDefined();
    expect(handoff).toMatch(/hand the message back.{0,60}(at once|immediately)/i);
    expect(handoff).toMatch(/(do not|never) retry/i);
    expect(handoff).not.toMatch(/wait|push once more/i);
    expect(text).not.toMatch(/tell the user the message/i);
  });

  it("links the starter's exit 3 handoff to the full instructions", async () => {
    const text = await prose("deck-kit/skills/start-a-project/starter/README.md");
    expect(text).toMatch(/exit 3.{0,250}\[tell-the-user\]\(https:\/\/github\.com\/mike-north\/liquideck\/blob\/main\/deck-kit\/skills\/tell-the-user\/SKILL\.md\)/i);
    expect(text).not.toMatch(/wait about ten seconds.{0,80}push once more/i);
  });

  it("assigns the final push to the designer through the arc", async () => {
    const text = await prose("deck-kit/skills/arc/SKILL.md");
    expect(text).toMatch(/4\. \*\*Tell the user\*\*.{0,300}designer.{0,200}push:deck/);
    expect(text).toMatch(/orchestrating agent.{0,120}(report|relay).{0,100}(outcome|result)/);
  });
});

describe("how the roles test, research and hand off", () => {
  it.each(["deck-kit/agents/designer.md", "deck-kit/agents/curator.md", "deck-kit/skills/arc/SKILL.md"])("takes expected values from the design or the ask, never from output, in %s", async (path) => {
    const text = await prose(path);
    expect(text).toMatch(/expected values? .{0,60}(from|come from) the (design|ask).{0,40}(design|ask)/);
    expect(text).toMatch(/(question for|asked of) the user/);
    expect(text).toMatch(/never.{0,20}cop(y|ying) what the code (drew|returned|produced)/);
  });

  it("asks for a value the ask does not give before any code", async () => {
    const text = await prose("deck-kit/skills/before-any-code/SKILL.md");
    expect(text).toMatch(/value the design needs and the ask does not give.{0,160}is asked here/);
  });

  it("carries every difference the notes record into the closing list", async () => {
    const text = await prose("deck-kit/skills/tell-the-user/SKILL.md");
    expect(text).toMatch(/## 3\. What is not possible, and what differs from the ask/);
    expect(text).toMatch(/every other place the build differs from the ask.{0,200}read the project's notes.{0,80}carry every difference/);
  });

  it.each(["deck-kit/agents/designer.md", "deck-kit/agents/curator.md"])("hands back every difference from the ask, read back from the role's notes, in %s", async (path) => {
    const text = await prose(path);
    expect(text).toMatch(/every place .{0,40}differs? from the ask, read back from your own notes/i);
  });

  it.each(["deck-kit/agents/curator.md", "deck-kit/skills/research-before-proposing/SKILL.md"])("checks a license the first time a package or tool is proposed in %s", async (path) => {
    const text = await prose(path);
    expect(text).toMatch(/plan.{0,200}command-line tool/);
    expect(text).toMatch(/first time .{0,30}proposed, not at the handoff.{0,40}record/);
  });

  it("names a need, not an unchecked package, when the designer relays one", async () => {
    const text = await prose("deck-kit/agents/designer.md");
    expect(text).toMatch(/not a package's name.{0,120}only once its license is recorded/);
  });

  it.each(["deck-kit/agents/designer.md", "deck-kit/skills/research-before-proposing/SKILL.md"])("opens each Marketplace listing's images in %s", async (path) => {
    const text = await prose(path);
    expect(text).toMatch(/open each listing's images/i);
  });

  it("writes no screenshot absence for an image never opened", async () => {
    const text = await prose("deck-kit/skills/research-before-proposing/SKILL.md");
    expect(text).toMatch(/thumbnail_cdn.{0,200}only for an image that was opened and failed/);
  });

  it.each(["deck-kit/agents/curator.md", "deck-kit/skills/tell-the-user/SKILL.md"])("writes no setup step for what the ask says the user already has in %s", async (path) => {
    const text = await prose(path);
    expect(text).toMatch(/what the ask says (the user|they) already ha(s|ve).{0,120}already installed/);
  });

  it("keeps the curator's tests whole and growing", async () => {
    const designer = await prose("deck-kit/agents/designer.md");
    expect(designer).toMatch(/## Layers you never touch.{0,800}curator's tests.{0,200}never overwrite, delete or cut a case/);
    const curator = await prose("deck-kit/agents/curator.md");
    expect(curator).toMatch(/Your tests only grow/);
    expect(curator).toMatch(/case removed is named in what you hand back/);
  });

  it("has the curator serve a first success after a first-ever failure", async () => {
    const text = await prose("deck-kit/agents/curator.md");
    expect(text).toMatch(/Serve each source on the test deck.{0,120}first fetch before any value.{0,60}first success.{0,40}fresh/);
  });
});

describe("teaching that affects integration designs", () => {
  it("warns that own-date filters discard inherited deadlines before the deck can count them", async () => {
    const guide = await prose("deck-kit/integrations/omnifocus.md");
    expect(guide).toMatch(/hasDue.{0,180}dueBefore.{0,300}t\.dueDate/);
    expect(guide).toMatch(/before.{0,100}deck/);
    expect(guide).toMatch(/fields.{0,150}effectiveDueDate/);
    expect(guide).toMatch(/100.{0,180}all: true/);
    expect(guide).toMatch(/code reading.{0,180}not.{0,80}real OmniFocus/);
  });

  it("puts the scoped route first for fixed windows and requires a missing operation for the SDK", async () => {
    const guide = await prose("deck-kit/integrations/omnifocus.md");
    const jobs = guide.slice(guide.indexOf("## Which route suits which job"));
    expect(jobs).toMatch(/fixed window.{0,150}route 1/);
    expect(jobs).toMatch(/route 2.{0,220}operation.{0,120}route 1/);
    expect(jobs).not.toMatch(/when the user will not run a server/);
  });

  it("asks whether named custom perspectives already exist and offers Forecast otherwise", async () => {
    const guide = await prose("deck-kit/integrations/omnifocus.md");
    expect(guide).toMatch(/ask.{0,180}perspectives.{0,100}already exist/i);
    expect(guide).toMatch(/Forecast.{0,60}fallback/);
  });

  it("makes the proposal carry Marketplace findings, unavailable images and the preference question", async () => {
    const proposal = await prose("deck-kit/skills/before-any-code/SKILL.md");
    expect(proposal).toMatch(/Marketplace.{0,180}listing.{0,180}interaction/);
    expect(proposal).toMatch(/name and link the listings/);
    expect(proposal).toMatch(/screenshots.{0,200}(cannot|could not).{0,80}shown/);
    expect(proposal).toMatch(/Which (parts|features).{0,80}like\?/);
  });

  it("gives shared research and guide corrections a project file instead of an installed-guide edit", async () => {
    for (const path of ["deck-kit/agents/curator.md", "deck-kit/integrations/README.md", "deck-kit/skills/research-before-proposing/SKILL.md"]) {
      const text = await prose(path);
      expect(text, path).toContain("notes/integrations.md");
      expect(text, path).toMatch(/read-only/);
    }
  });

  it.each(["deck-kit/agents/curator.md", "deck-kit/agents/designer.md", "deck-kit/skills/research-before-proposing/SKILL.md", "deck-kit/skills/arc/SKILL.md", "deck-kit/integrations/README.md"])("preserves separate research files and requires both handoff reads in %s", async (path) => {
    const text = await prose(path);
    expect(text).toMatch(/curator.{0,100}notes\/integrations\.md/);
    expect(text).toMatch(/designer.{0,100}notes\/marketplace\.md/);
    expect(text).toMatch(/(write|writing|writes) only (your|their|its) own note/);
    expect(text).toMatch(/orchestrating agent reads both.{0,80}before.{0,60}proposal/);
    expect(text).toMatch(/designer reads both.{0,80}before building/);
  });

  it.each(["deck-kit/agents/designer.md", "deck-kit/skills/research-before-proposing/SKILL.md"])("keeps each listing's link beside its name and interactions in %s", async (path) => {
    const text = await prose(path);
    expect(text).toMatch(/notes\/marketplace\.md.{0,150}each listing.{0,80}link.{0,50}beside.{0,40}name.{0,40}interactions/);
  });

  it.each(["deck-kit/agents/curator.md", "deck-kit/skills/research-before-proposing/SKILL.md"])("requires a licence check for notes, setup tools and unchosen packages in %s", async (path) => {
    const text = await prose(path);
    expect(text).toMatch(/note counts as naming.{0,100}setup tool.{0,100}unchosen/i);
    expect(text).toMatch(/check.{0,60}license.{0,60}or leave.{0,30}out/i);
  });

  it("requires the user handoff to install the CLI and app server before service or key commands", async () => {
    const guide = await prose("deck-kit/integrations/omnifocus.md");
    const setup = guide.slice(guide.indexOf("**Setting it up**"), guide.indexOf("**The client**"));
    expect(setup).toMatch(/handoff.{0,100}commands.{0,40}in order/i);
    expect(setup).toMatch(/CLI.{0,80}before the first `macts` command/);
    expect(setup).toMatch(/OmniFocus server.{0,80}before.{0,80}service.{0,80}key/);
  });

  it.each(["deck-kit/integrations/omnifocus.md", "deck-kit/skills/build-a-key/SKILL.md"])("limits URL-opening promises at the design choice in %s", async (path) => {
    const text = await prose(path);
    expect(text).toMatch(/openUrl.{0,80}cannot observe.{0,100}app.{0,80}opened.{0,60}item/);
    expect(text).toMatch(/(never|no|not).{0,60}automatic fallback/i);
    expect(text).toMatch(/(separate|manual).{0,40}gesture/);
  });

  it("recommends the explicit task URL and explains why the SDK's item route cannot promise that target", async () => {
    const guide = await prose("deck-kit/integrations/omnifocus.md");
    const jobs = guide.slice(guide.indexOf("## Which route suits which job"));
    expect(jobs).toMatch(/Opening one task.{0,120}route 1.{0,100}no.{0,80}opening operation/);
    expect(jobs).toMatch(/Opening one task.{0,200}route 3.{0,80}omnifocus:\/\/\/task\//);
    expect(guide).toMatch(/openItem.{0,160}item type.{0,220}backing task.{0,120}share an ID/);
    expect(guide).not.toMatch(/openItem` wraps the task URL|use route 2's `openItem/);
  });

  it.each(["deck-kit/integrations/omnifocus.md", "deck-kit/skills/build-a-key/SKILL.md", "deck-kit/skills/the-model/SKILL.md", "packages/core/src/open.ts"])("teaches invalid task IDs as failed actions and preserves repeating IDs in %s", async (path) => {
    const text = await prose(path);
    expect(text).toContain("ab7XE6LYJBv.0");
    expect(text).toMatch(/openTask failed/);
  });

  it("teaches first-fetch failure beside view.data in both authoring skills and the public contract", async () => {
    for (const path of ["deck-kit/skills/the-model/SKILL.md", "deck-kit/skills/build-a-key/SKILL.md", "packages/core/src/types.ts"]) {
      const text = await prose(path);
      expect(text, path).toMatch(/first fetch fails.{0,100}value.{0,60}undefined.{0,80}stale.{0,40}true/i);
    }
  });

  it("permits a client-derived narrow answer while preserving arguments and real fetch assignability", async () => {
    const text = await prose("deck-kit/skills/build-a-key/SKILL.md");
    const curator = await prose("deck-kit/agents/curator.md");
    expect(curator).toMatch(/client-derived.{0,120}(narrow|subset)/);
    expect(curator).not.toContain("never a type of your own");
    expect(text).toMatch(/narrow.{0,100}(input|answer).{0,180}Pick/);
    expect(text).toMatch(/Parameters<typeof queryTasks>/);
    expect(text).toMatch(/real call.{0,140}assignab/i);
    expect(text).toMatch(/newly (read|consumed) field.{0,200}(explicit|deliberate)/);
    expect(text).not.toContain("the call typed from the client (`query: typeof queryTasks`), never as a type of your own");
  });

  it("explains truthful date boundaries separately from client-derived fields", async () => {
    const text = await prose("deck-kit/skills/build-a-key/SKILL.md");
    expect(text).toMatch(/@macts\/omnifocus.{0,100}0\.2\.0.{0,150}Date.{0,150}(string|JSON)/);
    expect(text).toMatch(/Pick.{0,200}(unaffected|other) fields/);
    expect(text).toMatch(/date.{0,140}(comment|document)/);
    expect(text).toMatch(/parseDate.{0,120}before.{0,60}(logic|count|filter)/);
    expect(text).toMatch(/serving.{0,100}never runs the fetch/);
  });

  // These worked examples teach complete declarations and their context.
  // A matching fragment alone cannot teach how the pieces fit together.
  it.each([
    { skill: "build-a-key", example: "src/sources/omnifocus.ts", language: "ts", from: "/**\n * Only the task fields", until: "/** The lists without one task" },
    { skill: "build-a-key", example: "test/rings.test.tsx", language: "tsx" },
    { skill: "build-a-key", example: "test/cascade.test.ts", language: "ts" },
    { skill: "draw-a-key", example: "src/style.ts", language: "ts" },
    { skill: "draw-a-key", example: "src/roles.ts", language: "ts" },
    { skill: "draw-a-key", example: "test/night.test.tsx", language: "tsx" },
    { skill: "the-model", example: "src/keys/rings.tsx", language: "tsx", from: "const RINGS" },
    { skill: "the-model", example: "src/keys/ops.tsx", language: "tsx", from: "/** Which key is armed" },
    { skill: "the-model", example: "src/keys/grid.ts", language: "ts" },
    { skill: "the-model", example: "src/sources/omnifocus.ts", language: "ts", from: "/** The lists without one task" },
  ])("keeps $example whole in $skill, with its From line and current code", async ({ skill, example, language, from, until }) => {
    const markdown = await readFile(new URL(`../../deck-kit/skills/${skill}/SKILL.md`, import.meta.url), "utf8");
    const source = await readFile(new URL(`../../deck-kit/examples/${example}`, import.meta.url), "utf8");
    const start = from === undefined ? 0 : source.indexOf(from);
    const end = until === undefined ? source.length : source.indexOf(until, start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const excerpt = source.slice(start, end).trim();
    expect(markdown).toContain(`From [\`${example}\`](../../examples/${example}):\n\n\`\`\`${language}\n${excerpt}\n\`\`\``);
  });
});


it("accepts registry-only license evidence and carries every setup tool through the handoff", async () => {
  const research = await prose("deck-kit/skills/research-before-proposing/SKILL.md");
  expect(research).toMatch(/registry.{0,120}license.{0,100}sufficient/i);
  expect(research).toMatch(/separate repository.{0,60}LICENSE.{0,80}not required/i);
  const handoff = await prose("deck-kit/skills/tell-the-user/SKILL.md");
  expect(handoff).toMatch(/every named setup tool.{0,150}license.{0,150}notes\/integrations\.md/i);
});

it("teaches the generic account's pending, first-failure and recovery pictures with its complete worked test", async () => {
  const text = await prose("deck-kit/skills/build-a-key/SKILL.md");
  expect(text).toMatch(/first failure.{0,180}before any value/i);
  const markdown = await readFile(new URL("../../deck-kit/skills/build-a-key/SKILL.md", import.meta.url), "utf8");
  const source = await readFile(new URL("../../deck-kit/examples/test/account.test.tsx", import.meta.url), "utf8");
  expect(markdown).toContain(source.slice(source.indexOf('it("distinguishes waiting')).trim());
});

describe("kept obligations", () => {
  it("states where what must be undone lives and how due pieces change other sources", async () => {
    const markdown = await readFile(new URL("../../deck-kit/skills/the-model/SKILL.md", import.meta.url), "utf8");
    const section = markdownSection(markdown.replace(/^> /gm, ""), "## The rule: what must be undone lives in the world");
    expect(section).toContain("Anything that changes the world and must later be undone lives in the world as data; UI state never owes the world anything.");
    expect(section).toContain("If an app already holds it (OmniFocus holds a task's due date, Do Not Disturb holds whether it is on), it stays a source of that app, and the deck never keeps a copy.");
    expect(section).toContain("If no app holds it, such as when a focus timer ends, the deck keeps it itself: a kept source, defineKeptSource({ name, shape, initial }), written by actions and read like any source.");
    expect(section).toContain("A due piece's expected changes and its body's writes may change its own source, ordinary kept data or another listed due source.");
    expect(section).toContain("Changing another listed due source is an external change of that obligation: its moment is compared once the changing piece's whole operation settles, meaning its runs and their writes, not a follow-on still waiting to be admitted.");
    expect(section).toContain("A final move or clear cancels that obligation's piece, logged as was not performed: a complete external change moved or removed its moment.");
    expect(section).toContain("On ordinary kept data, two pieces' body writes never hold, refuse or overtake one another.");
    expect(section).toContain("A due write of a listed due source that another due piece is still changing is refused at once, without waiting, and cancels the writer's remaining work, logged as its write of <name> was refused: what <other> had due at <at> is changing <name>.");
    expect(section).toContain("To wait rather than be refused, declare the change of the other source as the action's expected change: the set is then not admitted while another piece is changing that source.");
    expect(section).toContain("This moves the refusal rather than removing it: if the declaring set is admitted first, it holds the source, and the other piece's later write of it is refused instead.");
  });
  it("states what an action expects when it changes source data", async () => {
    const markdown = await readFile(new URL("../../deck-kit/skills/the-model/SKILL.md", import.meta.url), "utf8");
    const section = markdownSection(markdown, "## Actions, and what they expect");
    expect(section).toContain("An action that changes data a source reads says what it expects the data to become: action(run, { expect: (payload) => source.patch((data) => …) }).");
  });
  it("directs the curator to keep obligations as data and state expected changes", async () => {
    const markdown = await readFile(new URL("../../deck-kit/agents/curator.md", import.meta.url), "utf8");
    const section = markdownSection(markdown, "## Writing the actions");
    expect(section).toContain("Anything that changes the world and must later be undone lives in the world as data.");
    expect(section).toContain("A timer that must end, a mode that must be turned off, a keep-awake: the action writes it to the world (the app, a Focus mode, or, when no app holds it, a kept source), and a source reads it back.");
    expect(section).toContain("Never a record file of your own: a kept source is how the deck keeps data no app holds.");
    expect(section).toContain("An action that changes what a source reads says what the data becomes, with expect: (payload) => source.patch((data) => …).");
    expect(section).toContain("For a kept source the expected change is also what is kept: it is written at the press, so a run that only waits or acts needs no write of its own, and a run that changes the kept data mid-run uses write from its context.");
  });
  it("does not teach that due bodies lack write authority", async () => {
    for (const path of [
      "deck-kit/skills/the-model/SKILL.md",
      "deck-kit/skills/build-a-key/SKILL.md",
      "deck-kit/agents/curator.md",
      "deck-kit/agents/designer.md",
    ]) {
      const text = await prose(path);
      expect(text).not.toMatch(/due.{0,80}(?:bodies|runs|actions).{0,100}(?:cannot|can not|may not|must not|never|are unable to|are not allowed to|do not)\s+(?:\w+\s+){0,3}write/i);
    }
  });
  it("checks a named section including its subsections, but not the next peer section", () => {
    const markdown = "## Before\nOutside.\n## Owed work\nFirst.\n```md\n## A code heading\n```\n### Detail\nSecond.\n## After\nOutside again.";
    expect(markdownSection(markdown, "## Owed work")).toContain("Second.");
    expect(markdownSection(markdown, "## Owed work")).not.toContain("Outside");
    expect(() => markdownSection(markdown, "## Missing")).toThrow();
  });
  it("reads inline code the same way whether its span wraps or stays on one line", () => {
    const unwrapped = "## Actions\nExpect `source.patch( data)` here.";
    const wrapped = "## Actions\nExpect `source.patch(\ndata)` here.";
    expect(markdownSection(unwrapped, "## Actions")).toContain("Expect source.patch( data) here.");
    expect(markdownSection(wrapped, "## Actions")).toContain("Expect source.patch( data) here.");
  });
  it("carries the cross-source conflict's log reason in the model's section", async () => {
    const path = "deck-kit/skills/the-model/SKILL.md";
    const markdown = await readFile(new URL(`../../${path}`, import.meta.url), "utf8");
    const section = markdownSection(markdown, "#### Choosing when to mark completion");
    expect(section).toContain("its write of <name> was refused: what <other> had due at <at> is changing <name>");
  });
  it.each([
    ["deck-kit/skills/build-a-key/SKILL.md", "## Checking a kept obligation"],
    ["deck-kit/agents/designer.md", "## Registering and showing owed work"],
    ["deck-kit/agents/curator.md", "## Kept obligations"],
  ])("links %s to the model's cross-source teaching", async (path, heading) => {
    const markdown = await readFile(new URL(`../../${path}`, import.meta.url), "utf8");
    const section = markdownSection(markdown, heading);
    const links = [...section.matchAll(/\[([^\]]+)\]\(([^)\s]+)\)/g)];
    expect(links.some(link => {
      const label = link[1] ?? "";
      const target = link[2] ?? "";
      const hash = target.indexOf("#");
      return label.includes("cross-source rule") && hash >= 0 && target.slice(hash + 1) === "choosing-when-to-mark-completion"
        && findReferences(path, link[0]).some(reference => reference.resolved === "deck-kit/skills/the-model/SKILL.md");
    })).toBe(true);
  });
  it.each([
    ["deck-kit/skills/build-a-key/SKILL.md", "## Checking a kept obligation"],
    ["deck-kit/agents/designer.md", "## Registering and showing owed work"],
    ["deck-kit/agents/curator.md", "## Kept obligations"],
  ])("links %s to the model's completion-marking choice", async (path, heading) => {
    const markdown = await readFile(new URL(`../../${path}`, import.meta.url), "utf8");
    const section = markdownSection(markdown, heading);
    const links = [...section.matchAll(/\[([^\]]+)\]\(([^)\s]+)\)/g)];
    expect(links.some(link => {
      const label = link[1] ?? "";
      const target = link[2] ?? "";
      const hash = target.indexOf("#");
      return label.includes("Choosing when to mark completion") && hash >= 0 && target.slice(hash + 1) === "choosing-when-to-mark-completion"
        && findReferences(path, link[0]).some(reference => reference.resolved === "deck-kit/skills/the-model/SKILL.md");
    })).toBe(true);
  });
  it.each([
    "deck-kit/skills/the-model/SKILL.md",
    "deck-kit/skills/build-a-key/SKILL.md",
    "deck-kit/agents/designer.md",
    "deck-kit/agents/curator.md",
  ])("does not repeat the stale listed-source sentence in %s", async (path) => {
    const text = (await prose(path)).toLowerCase();
    for (const verb of ["remains", "is"]) {
      for (const form of ["refuse", "refuses", "refused", "refusing", "refusal"]) {
        expect(text).not.toContain(`another listed due source ${verb} ${form}`);
      }
    }
  });
  it("teaches registration, fresh late selection, explicit start settlement and post-success acknowledgement", async () => {
    const model = await prose("deck-kit/skills/the-model/SKILL.md");
    const build = await prose("deck-kit/skills/build-a-key/SKILL.md");
    expect(model).toContain("dueSources"); expect(model).toMatch(/perform\(now\).{0,300}pure/i);
    expect(model).toMatch(/acknowledgement in the dispatched body after all required external steps succeed/i);
    expect(model).toContain("endFocusAfterUndo"); expect(model).not.toMatch(/due.{0,80}bodies.{0,100}cannot write/i);
    expect(build).toContain("workRun(startFocus)"); expect(build).toMatch(/restart.{0,180}late/i);
  });
  it("links the curator to the model's completion rules", async () => {
    const curator = await prose("deck-kit/agents/curator.md");
    const section = curator.split("## Kept obligations")[1]?.split("## ")[0];
    expect(section).toBeDefined();
    expect(section).toContain("../skills/the-model/SKILL.md#choosing-when-to-mark-completion");
  });
});
