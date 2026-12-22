/**
 * A deck whose one source declares a secret, for the pack test: the pack
 * step bundles this deck, and the test proves the stored secret's value
 * reaches no file the pack writes. The fetch never runs in the test.
 */
import { STREAM_DECK_PLUS_XL, at, defineDeck, defineSource, key, page } from "@liquideck/core";

/** A source that needs the macts key and serves a fixed count. */
const tasks = defineSource({
  name: "tasks",
  shape: { pastDue: "integer" },
  secrets: ["mactsApiKey"],
  fetch: ({ secrets }) => Promise.resolve({ pastDue: secrets.mactsApiKey.length }),
});

/** The past-due count as a plain tree: one text node, since this deck is only ever packed. */
const pastDue = key({
  read: (view) => view.data(tasks).value?.pastDue,
  show: (count) => ({ type: "text", x: 72, y: 72, children: [count === undefined ? "…" : String(count)] }),
});

export default defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("p", [at(0, 0, pastDue)])] });
