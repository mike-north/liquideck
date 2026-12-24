import { STREAM_DECK, at, defineDeck, key, page, showPage } from "@liquideck/core";

const label = (text: string) => ({ type: "text" as const, x: 72, y: 72, children: [text] });
export default defineDeck({ device: STREAM_DECK, pages: [
  page("home", [at(2, 4, key({ show: () => label("home"), tap: showPage("other") }))]),
  page("other", [at(2, 4, key({ show: () => label("other"), tap: showPage("home") }))]),
] });
