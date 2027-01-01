/** Session keys retain their last count and state when the source stops answering. */
import { Ring } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { expect, it } from "vitest";
import deck from "../src/deck.js";
import { claude } from "../src/sources/claude.js";
import { CLAUDE_NORMAL } from "./data.js";

it("keeps a session's last wait and colour, still and marked stale, and the overall count", async () => {
  const live = await startDeck(deck, { at: "2026-11-02T10:40", data: [serving(claude, CLAUDE_NORMAL)] });
  await live.fail(claude, "unavailable");
  await live.advanceToNextFetch(claude);
  const [wait, label] = live.key(0, 0).texts;
  expect(label).toBe("liquideck stale");
  expect(live.key(0, 0).shows).toEqual(<Ring color="#ff9f0a" text={wait ?? ""} label={"liquideck\nstale"} glow={1} />);
  expect(live.key(0, 4).texts).toEqual(["2", "claude stale"]);
});

it("marks the overflow count stale as well", async () => {
  const sessions = [...CLAUDE_NORMAL.sessions, { ...CLAUDE_NORMAL.sessions[3], id: "s-5" }];
  const live = await startDeck(deck, { at: "2026-11-02T10:40", data: [serving(claude, { sessions })] });
  await live.fail(claude, "unavailable");
  await live.advanceToNextFetch(claude);
  expect(live.key(0, 3).texts).toEqual(["+2", "more stale"]);
});
