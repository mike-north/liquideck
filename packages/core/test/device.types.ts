import { STREAM_DECK, STREAM_DECK_PLUS_XL, defineDeck, describeDeck, deviceFacts, page, stripLayer, type DeckSpec, type DeviceFacts, type DeviceType } from "../src/index.js";

const pages = [page("home", [])];
const layer = stripLayer({ show: () => null });
// @ts-expect-error The 15-key model has no dials.
defineDeck({ device: STREAM_DECK, pages, dials: {} });
// @ts-expect-error The 15-key model has no touch strip.
defineDeck({ device: STREAM_DECK, pages, strip: layer });
const invalid: DeckSpec = { device: STREAM_DECK, pages, dials: {} };
// @ts-expect-error A fresh specification catches misspellings.
defineDeck({ device: STREAM_DECK_PLUS_XL, pages, dial: {} });
// @ts-expect-error A fresh specification catches misspelled styles.
defineDeck({ device: STREAM_DECK_PLUS_XL, pages, stlye: {} });
const typed: DeckSpec = { device: STREAM_DECK, pages };
defineDeck(typed);
defineDeck({ ...typed, dials: {} });
const fifteen = { device: STREAM_DECK, pages } as const;
defineDeck({ ...fifteen });
// @ts-expect-error A literal-preserving spread cannot add dials.
defineDeck({ ...fifteen, dials: {} });
const wide: DeviceType = Math.random() > 0.5 ? STREAM_DECK : STREAM_DECK_PLUS_XL;
const wideSpec = { device: wide, pages };
defineDeck(wideSpec);
defineDeck({ ...wideSpec });
defineDeck({ ...wideSpec, dials: {} });
defineDeck({ ...wideSpec, strip: layer });
const build = (device: DeviceType) => {
  defineDeck({ device, pages });
  defineDeck({ device, pages, dials: {} });
  defineDeck({ device, pages, strip: layer });
  if (device === STREAM_DECK_PLUS_XL) defineDeck({ device, pages, dials: {}, strip: layer });
};
const correlated: DeckSpec = Math.random() > 0.5 ? { device: STREAM_DECK, pages } : { device: STREAM_DECK_PLUS_XL, pages, dials: {} };
defineDeck(correlated);
defineDeck({ ...correlated });
defineDeck({ device: STREAM_DECK_PLUS_XL, pages, dials: {}, strip: layer, start: (now) => now.getHours() > 12 ? "home" : "home" });
const width: number = deviceFacts(STREAM_DECK_PLUS_XL).strip.sliceWidth;
const facts = deviceFacts(wide);
const checkedNumbers: number[] = [];
const checkedMissing: undefined[] = [];
if (facts.type === STREAM_DECK_PLUS_XL) checkedNumbers.push(facts.strip.sliceWidth);
if (facts.type === STREAM_DECK) checkedMissing.push(facts.strip);
export { invalid, build, width, checkedNumbers, checkedMissing };

interface LabeledDeck extends DeckSpec { readonly label: string }
interface LabeledFacts extends DeviceFacts { readonly label: string }
const xl: DeckSpec = { device: STREAM_DECK_PLUS_XL, pages, dials: {} };
defineDeck(xl);
const extendable = (deck: LabeledDeck, facts: LabeledFacts) => { defineDeck(deck); return `${deck.label}: ${facts.label}`; };
const layouts = ([STREAM_DECK, STREAM_DECK_PLUS_XL] as const).map((device) =>
  defineDeck({ device, pages: pagesFor(deviceFacts(device)), ...dialsFor(device) }),
);
function pagesFor(device: DeviceFacts) { return device.keys.columns > 0 ? pages : []; }
function dialsFor(device: DeviceType) { return device === STREAM_DECK_PLUS_XL ? { dials: {} } : {}; }
export { extendable, layouts };

const reuse = (spec: DeckSpec) => {
  if (spec.device === STREAM_DECK_PLUS_XL) defineDeck({ ...spec, dials: {} });
};
export { reuse };

/** A generic helper preserves the + XL's dial and strip capabilities. */
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- This checks a caller whose device is generic.
function makeXL<T extends typeof STREAM_DECK_PLUS_XL>(device: T) {
  return defineDeck({ device, pages, dials: {}, strip: layer });
}
const narrowedFacts = deviceFacts(wide);
if (narrowedFacts.type === STREAM_DECK_PLUS_XL) checkedNumbers.push(narrowedFacts.strip.sliceWidth);
const widenedFacts: DeviceFacts = deviceFacts(wide);
if (widenedFacts.type === STREAM_DECK_PLUS_XL) {
  // @ts-expect-error Widening to DeviceFacts loses the device/strip correlation.
  checkedNumbers.push(widenedFacts.strip.sliceWidth);
  if (widenedFacts.strip !== undefined) checkedNumbers.push(widenedFacts.strip.sliceWidth);
}
export { makeXL };

const describedFacts = describeDeck(defineDeck({ device: STREAM_DECK_PLUS_XL, pages })).device;
if (describedFacts.type === STREAM_DECK_PLUS_XL) {
  // @ts-expect-error A description exposes the widened DeviceFacts interface.
  checkedNumbers.push(describedFacts.strip.sliceWidth);
  if (describedFacts.strip !== undefined) checkedNumbers.push(describedFacts.strip.sliceWidth);
}
