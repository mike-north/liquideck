/** Session keys retain their last count and state when the source stops answering. */
import { Words } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { expect, it } from "vitest";
import deck from "../src/deck.js";
import { claude } from "../src/sources/claude.js";
import { CLAUDE_NORMAL } from "./data.js";

it("shows the session name, wait, state and stale status, and retains the overall count", async () => {
  const live = await startDeck(deck, { at: "2026-11-02T10:40", data: [serving(claude, CLAUDE_NORMAL)] });
  await live.fail(claude, "unavailable");
  await live.advanceToNextFetch(claude);
  const text = live.key(0, 0).texts[0];
  expect(text).toMatch(/^liquideck .* allow\? stale$/);
  if (text === undefined) throw new Error("session text was not drawn");
  expect(live.key(0, 0).shows).toEqual(<Words text={text} color="#ff9f0a" scroll />);
  expect(live.key(0, 4).texts).toEqual(["2", "claude stale"]);
});

it("marks the overflow count stale as well", async () => {
  const sessions = [...CLAUDE_NORMAL.sessions, { ...CLAUDE_NORMAL.sessions[3], id: "s-5" }];
  const live = await startDeck(deck, { at: "2026-11-02T10:40", data: [serving(claude, { sessions })] });
  await live.fail(claude, "unavailable");
  await live.advanceToNextFetch(claude);
  expect(live.key(0, 3).texts).toEqual(["+2", "more stale"]);
});
