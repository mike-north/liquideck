/** The authenticated account source is served as data; no credential or request reaches the world. */
import { Ring, STREAM_DECK_PLUS_XL, at, defineDeck, key, page } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { expect, it, vi } from "vitest";
import { account } from "../src/sources/account.js";

/** A single account key: pending and failed-before-data have different pictures; a missing credential names what to store. */
const deck = defineDeck({
  device: STREAM_DECK_PLUS_XL,
  pages: [page("account", [at(0, 0, key({
    read: (view) => view.data(account),
    show: ({ value, stale, missingSecret }) => <Ring color="#5e5ce6" glow={0} text={missingSecret ? "store" : value?.login ?? (stale ? "unavailable" : "…")} label={missingSecret?.name} />,
  }))])],
});

it("serves an authenticated source without running its client, including after a replug", async () => {
  const request = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("test sentinel: no network"));
  try {
    const live = await startDeck(deck, { at: "2026-11-04T10:00", data: [serving(account, { login: "sentinel" })] });
    expect(live.key(0, 0).texts).toEqual(["sentinel"]);
    await live.replug();
    expect(live.key(0, 0).texts).toEqual(["sentinel"]);
    expect(request).not.toHaveBeenCalled();
  } finally {
    request.mockRestore();
  }
});

it("names the missing declared secret to store even when data was served", async () => {
  const live = await startDeck(deck, { at: "2026-11-04T10:00", data: [serving(account, { login: "sentinel" })], missingSecrets: ["accountToken"] });
  expect(live.key(0, 0).texts).toEqual(["store", "accountToken"]);
});

it("names the missing declared secret to store before any data arrives", async () => {
  const live = await startDeck(deck, { at: "2026-11-04T10:00", missingSecrets: ["accountToken"] });
  expect(live.key(0, 0).texts).toEqual(["store", "accountToken"]);
});

it("distinguishes waiting from a first failure, then recovers when the account answers", async () => {
  const live = await startDeck(deck, { at: "2026-11-04T10:00" });
  expect(live.key(0, 0).shows).toEqual(<Ring color="#5e5ce6" glow={0} text="…" />);

  await live.fail(account, "Account is unavailable");
  expect(live.key(0, 0).shows).toEqual(<Ring color="#5e5ce6" glow={0} text="unavailable" />);

  await live.serve(account, { login: "sentinel" });
  // Serving alone does not fetch again: the deck sees the account at its next fetch.
  await live.advanceToNextFetch(account);
  expect(live.key(0, 0).shows).toEqual(<Ring color="#5e5ce6" glow={0} text="sentinel" />);
});
