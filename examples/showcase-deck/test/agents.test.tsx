/**
 * The agent keys, as the design says: the four attention keys pulse in the
 * colour of the most pressing reason and hold still in a meeting; a tap puts
 * a session's words on the strip and its answers beneath the sessions; and
 * only what the strip shows whole can be answered.
 */
import { projectTree } from "@liquideck/core";
import { startDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";
import deck from "../src/deck.js";
import { agents, answer, answered } from "../src/sources/agents.js";
import { classify } from "../src/sources/hook-records.js";
import { latest, sentBy } from "../src/sources/sample-sessions.js";
import { at, meeting, MEETINGS, NOW, session, SESSIONS, start } from "./world.js";

const ATTENTION = [[0, 0], [0, 1], [1, 0], [1, 1]] as const;

describe("the attention keys", () => {
  it("pulse together in the colour of the most pressing reason, with the count", async () => {
    const live = await start();
    for (const [row, column] of ATTENTION) expect(projectTree(live.key(row, column).shows)).toMatchObject({ color: "#ff9f0a", moves: { period: 1_800 } });
    expect(live.key(0, 0).texts).toEqual(["3"]);
  });

  it("are one ring: each corner draws the circle about the same point between the four", async () => {
    const live = await start();
    const moved = ATTENTION.map(([row, column]) => /translate\((-?\d+) (-?\d+)\)/.exec(JSON.stringify(live.key(row, column).shows))?.slice(1).map(Number));
    expect(moved).toEqual([[0, 0], [-160, 0], [0, -160], [-160, -160]]);
  });

  it("show … before the sessions have reported", async () => {
    const live = await startDeck(deck, { at: NOW });
    expect(live.key(0, 0).texts).toEqual(["…"]);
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

  it("put the longest waiting first among equals", async () => {
    const live = await start({ meetings: MEETINGS, sessions: [session("later", "failed", "", { since: at("10:30") }), session("sooner", "failed", "", { since: at("10:10") })] });
    await live.key(0, 0).tap();
    expect(live.strip.texts[0]).toBe("sooner · failed");
  });

  it("say so when the sessions stop reporting", async () => {
    const live = await start();
    await live.fail(agents, "no answer");
    await live.advanceToNextFetch(agents);
    expect(live.key(1, 1).texts).toEqual(["stale"]);
  });
});

describe("the session keys", () => {
  const texts = (live: Awaited<ReturnType<typeof start>>) => [3, 4, 5, 6, 7, 8].map((column) => live.key(0, column).texts);

  it("say each session's name, reason and wait, and sweep while one works", async () => {
    const live = await start();
    expect(texts(live)).toEqual([["docs", "done 5 min"], ["web", "5 min"], ["billing", "failed 5 min"], ["?", "mobile", "asks 5 min"], ["infra", "allow? 5 min"], []]);
    expect(projectTree(live.key(0, 4).shows).moves).toEqual({ period: 2_400 });
  });

  it("hold still in a meeting, or when the sessions stop reporting", async () => {
    const quiet = await start();
    await quiet.fail(agents, "no answer");
    await quiet.advanceToNextFetch(agents);
    expect(projectTree(quiet.key(0, 4).shows).moves).toBeUndefined();
    const live = await start({ meetings: [meeting("standup", "10:30", "11:00")] });
    expect(projectTree(live.key(0, 4).shows).moves).toBeUndefined();
  });

  it("leave out a finished session before one that is not, when there are more than six", async () => {
    const live = await start({ sessions: [session("one", "working", ""), session("two", "done", ""), ...["three", "four", "five", "six", "seven"].map((name) => session(name, "failed", ""))] });
    expect(texts(live).map(([name]) => name)).toEqual(["one", "three", "four", "five", "six", "seven"]);
  });
});

describe("answering a session", () => {
  it("closes when the session asks something else, so its Allow never lands under a finger", async () => {
    const live = await start({ sessions: [session("infra", "permission", "git status")] });
    await live.key(0, 3).tap();
    await live.serve(agents, { sessions: [session("infra", "permission", "rm -r data", { ask: "infra-2" })] });
    await live.advanceToNextFetch(agents);
    expect(live.strip.shows).toBeNull();
    await live.key(1, 4).tap();
    expect(live.fired).toEqual([]);
  });

  it("offers only Open, and says stale, once the sessions stop reporting", async () => {
    const live = await start();
    await live.key(0, 7).tap();
    await live.fail(agents, "no answer");
    await live.advanceToNextFetch(agents);
    expect(live.strip.texts[0]).toBe("infra · stale");
    expect(live.key(0, 7).texts).toEqual(["infra", "stale"]);
    expect([3, 4].map((column) => live.key(1, column).texts)).toEqual([["Open"], []]);
  });

  it("denies, and opens the session", async () => {
    const live = await start();
    await live.key(0, 7).tap();
    await live.key(1, 5).tap();
    await live.key(0, 6).tap();
    await live.key(1, 3).tap();
    expect(live.strip.shows).toBeNull();
    expect(live.fired).toEqual([
      { action: "answer", payload: { session: "infra", ask: "infra-1", choice: "deny" } },
      { action: "openSession", payload: "mobile" },
    ]);
  });

  it("offers the choices of the question the sample story asks", async () => {
    const told = latest(sentBy(at("10:40"), at("10:39"))).find(({ session: name }) => name === "mobile");
    if (told === undefined) throw new Error("The story has no mobile session.");
    const live = await start({ sessions: [{ name: "mobile", ask: told.ask, since: told.at, ...classify(told.record) }] });
    await live.key(0, 3).tap();
    expect([3, 4, 5, 6].map((column) => live.key(1, column).texts)).toEqual([["Open"], ["SQLite"], ["Files"], ["Memory"]]);
  });

  it("changes only the request it was for", () => {
    const next = session("infra", "permission", "rm -r data", { ask: "infra-2" });
    const given = { session: "infra", ask: "infra-1", choice: "allow" };
    expect(answered([next], given)).toEqual([next]);
    expect(answered([session("infra", "permission", "git status")], given)[0]?.status).toBe("working");
  });

  it("keeps Open where it is when the sessions report again", async () => {
    const live = await start();
    await live.key(0, 7).tap();
    await live.fail(agents, "no answer");
    await live.advanceToNextFetch(agents);
    await live.serve(agents, { sessions: SESSIONS });
    await live.advanceToNextFetch(agents);
    expect([3, 4, 5].map((column) => live.key(1, column).texts)).toEqual([["Open"], ["Allow"], ["Deny"]]);
  });

  it("puts the words away on a tap on them, or on the session again", async () => {
    const live = await start();
    await live.key(0, 7).tap();
    await live.strip.tap();
    expect(live.strip.shows).toBeNull();
    await live.key(0, 7).tap();
    await live.key(0, 7).tap();
    expect(live.strip.shows).toBeNull();
    expect(live.fired).toEqual([]);
  });

  it("offers only Open for a question that holds an invisible character", async () => {
    const live = await start({ sessions: [session("mobile", "question", "Which\u200B?", { options: [{ label: "SQLite" }] })] });
    await live.key(0, 3).tap();
    expect([3, 4].map((column) => live.key(1, column).texts)).toEqual([["Open"], []]);
  });

  it.each([
    ["would be cut", "Delete the production database backups older than thirty days and tell nobody about it"],
    ["has a character that reorders it", "Files\u202E"],
    ["has a blank that looks like nothing", "SQLite\u3164"],
  ])("offers only Open for a question with a choice that %s", async (_, label) => {
    const live = await start({ sessions: [session("mobile", "question", "Which?", { options: [{ label: "SQLite" }, { label }] })] });
    await live.key(0, 3).tap();
    expect([3, 4].map((column) => live.key(1, column).texts)).toEqual([["Open"], []]);
  });

  it("allows a command it shows whole, and brings the request back if the answer fails", async () => {
    const live = await start();
    await live.key(0, 7).tap();
    expect(live.strip.texts).toEqual(["infra · allow?", "pnpm db:migrate --env staging"]);
    expect([3, 4, 5, 6].map((column) => live.key(1, column).texts)).toEqual([["Open"], ["Allow"], ["Deny"], []]);

    await live.key(1, 4).tap();
    expect(live.fired).toEqual([{ action: "answer", payload: { session: "infra", ask: "infra-1", choice: "allow" } }]);
    expect(live.key(0, 0).texts).toEqual(["2"]);
    expect(live.strip.shows).toBeNull();

    await live.failRun(answer, "infra is no longer asking that.");
    expect(live.key(0, 0).texts).toEqual(["3"]);
  });

  it("offers a question's own choices", async () => {
    const live = await start();
    await live.key(0, 6).tap();
    await live.key(1, 5).tap();
    expect(live.fired).toEqual([{ action: "answer", payload: { session: "mobile", ask: "mobile-1", choice: "Files" } }]);
  });

  it.each([
    ["is too long to show", `rm -r ${"build/output ".repeat(20)}now`],
    ["has a second line", "echo safe\nrm -r build"],
    ["has a character that does not draw", "rm -r build\u202E"],
    ["has a letter that looks like another", "rm -r b\u0443ild"],
    ["has spaces the strip would run together", "rm -r build   data"],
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
