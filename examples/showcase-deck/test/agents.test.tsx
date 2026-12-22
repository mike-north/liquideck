/**
 * The agent keys, as the design says: the four attention keys pulse in the
 * colour of the most pressing reason and hold still in a meeting; a tap puts
 * a session's words on the strip and its answers beneath the sessions; and
 * only what the strip shows whole can be answered.
 */
import { projectTree } from "@liquideck/core";
import { describe, expect, it } from "vitest";
import { agents, answer } from "../src/sources/agents.js";
import { meeting, session, SESSIONS, start } from "./world.js";

const ATTENTION = [[0, 0], [0, 1], [1, 0], [1, 1]] as const;

describe("the attention keys", () => {
  it("pulse together in the colour of the most pressing reason, with the count", async () => {
    const live = await start();
    for (const [row, column] of ATTENTION) expect(projectTree(live.key(row, column).shows)).toMatchObject({ color: "#ff9f0a", moves: { period: 1_800 } });
    expect(live.key(0, 0).texts).toEqual(["3"]);
  });

  it("rest when nobody needs the user: a finished session can wait", async () => {
    const live = await start({ sessions: SESSIONS.slice(0, 2) });
    expect(live.key(0, 0).texts).toEqual(["0"]);
    expect(projectTree(live.key(0, 0).shows).moves).toBeUndefined();
  });

  it("hold still in a meeting, and pulse again when it ends", async () => {
    const live = await start({ meetings: [meeting("standup", "10:30", "10:41")] });
    expect(projectTree(live.key(0, 0).shows)).toMatchObject({ color: "#ff9f0a", moves: undefined });
    await live.advance(60_000);
    expect(projectTree(live.key(0, 0).shows).moves).toEqual({ period: 1_800 });
  });

  it("step through the waiting sessions, the most pressing first, then give the strip back", async () => {
    const live = await start();
    const seen: (string | undefined)[] = [];
    for (let taps = 0; taps < 4; taps += 1) {
      await live.key(1, 1).tap();
      seen.push(live.strip.texts[0]);
    }
    expect(seen).toEqual(["infra · allow?", "mobile · asks", "billing · failed", undefined]);
  });

  it("say so when the sessions stop reporting", async () => {
    const live = await start();
    await live.fail(agents, "no answer");
    await live.advanceToNextFetch(agents);
    expect(live.key(1, 1).texts).toEqual(["stale"]);
  });
});

describe("answering a session", () => {
  it("allows a command it shows whole, and brings the request back if the answer fails", async () => {
    const live = await start();
    await live.key(0, 7).tap();
    expect(live.strip.texts).toEqual(["infra · allow?", "pnpm db:migrate --env staging"]);
    expect([3, 4, 5, 6].map((column) => live.key(1, column).texts)).toEqual([["Allow"], ["Deny"], ["Open"], []]);

    await live.key(1, 3).tap();
    expect(live.fired).toEqual([{ action: "answer", payload: { session: "infra", ask: "infra-1", choice: "allow" } }]);
    expect(live.key(0, 0).texts).toEqual(["2"]);
    expect(live.strip.shows).toBeNull();

    await live.failRun(answer, "infra is no longer asking that.");
    expect(live.key(0, 0).texts).toEqual(["3"]);
  });

  it("offers a question's own choices", async () => {
    const live = await start();
    await live.key(0, 6).tap();
    await live.key(1, 4).tap();
    expect(live.fired).toEqual([{ action: "answer", payload: { session: "mobile", ask: "mobile-1", choice: "Files" } }]);
  });

  it.each([
    ["is too long to show", `rm -r ${"build/output ".repeat(20)}now`],
    ["has a second line", "echo safe\nrm -r build"],
    ["has a character that does not draw", "rm -r build\u202E"],
  ])("offers only Open for a command that %s", async (_, command) => {
    const live = await start({ sessions: [session("infra", "permission", command)] });
    await live.key(0, 3).tap();
    expect([3, 4].map((column) => live.key(1, column).texts)).toEqual([["Open"], []]);
  });

  it("puts the words away after 30 s", async () => {
    const live = await start();
    await live.key(0, 7).tap();
    await live.advance(30_000);
    expect(live.strip.shows).toBeNull();
    expect(live.key(1, 3).shows).toBeNull();
  });
});
