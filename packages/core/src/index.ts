/**
 * `@liquideck/core`: the programming model, data, UI state and the
 * clock, and its headless runtime.
 *
 * A deck is pages of keys, six dials and a strip. A control is a view: what
 * it shows is a pure function of what it reads, and a press is a list of
 * things to do. It reads three things:
 *
 * - **Data**, with `view.data(source)`: what the world says. It comes from
 *   sources, may be stale, and is fetched again after a replug. A write the
 *   deck makes to the world declares what it expects the data to become,
 *   and the deck shows that until the world reports again. What only the
 *   deck knows is a kept source (`defineKeptSource`), which the deck's
 *   actions write and the deck keeps across a restart.
 * - **UI state**, with `view.state(state)`: anything else the deck must
 *   remember, made with `state(...)`. Losing all of it on an unplug is
 *   acceptable, so nothing the world needs undone may live there.
 * - **The clock**, `view.now`: one clock for the whole deck, on a beat.
 *   `days(now)` is the local calendar day it falls in, and `within` says
 *   whether a moment falls in such a span, so no deck counts days by hand.
 *
 * UI state belongs to an owner, decided by where `state(...)` is called:
 * the deck (module scope), a key or dial factory (each call makes its own),
 * or a container (made fresh each time it shows, dropped when it closes).
 * Passing one state into two factories couples them; that is the only way
 * two controls share state.
 *
 * A press returns things to do, of three kinds: actions, made with
 * `defineActions`, which change the world; messages, made by calling a UI
 * state's handler by name (`night.toggle()`), which change UI state; and
 * page changes, made with `showPage`. One action ships ready-made,
 * `openUrl`, which opens a URL on the Mac.
 *
 * Pictures are trees of a curated SVG subset; the JSX factory is `@liquideck/core/jsx-runtime`, and the test
 * deck is `@liquideck/testing`. `keySvg` also turns a key's finished tree
 * into a preview without mounting a surface.
 *
 * @packageDocumentation
 */
export { BEAT_MS, FRAME_MS, exact, type ExactMoment } from "./clock.js";
export { days, within, type Span } from "./calendar.js";
export { parseDate } from "./parse-date.js";
export { oneOf, type DataOf, type DataShape, type FieldKind, type FieldValue, type ListShape, type OneOf, type ScalarKind } from "./shape.js";
export type { ActionDo, Do, Effects, ExpectedChange, Feed, KeptSource, MissingSecret, Reading, Source, SourceData, Stamped, StateRef, View } from "./types.js";
export { defineRoles, type Role, type Roles } from "./roles.js";
export { defineFeed, defineKeptSource, defineSource, type ConnectContext, type DueWork, type FeedSpec, type KeptSourceSpec, type SourceSpec } from "./source.js";
export { defineUndo, type Undo, type UndoRecord } from "./undo.js";
export type { FetchContext } from "./source-client.js";
export { action, defineActions, type Action, type ActionGroupOptions, type ActionOptions, type ActionSpec, type Actions, type Run, type RunContext } from "./actions.js";
export { openUrl } from "./open.js";
export { reaction, type Reaction, type ReactionSpec } from "./reaction.js";
export { state, type Handler, type Message, type Messages, type State, type StateSpec } from "./state.js";
export {
  container,
  dial,
  key,
  stripLayer,
  type Area,
  type Container,
  type ContainerSpec,
  type Dial,
  type DialSpec,
  type Key,
  type KeySpec,
  type Press,
  type PressEnd,
  type StripLayer,
  type StripLayerSpec,
} from "./controls.js";
export { across, at, columns, defineDeck, page, showPage, step, type Deck, type DeckSpec, type DeckSpecCommon, type DialNumber, type Page, type Placement } from "./layout.js";
export { assertDueSourceRegistration } from "./due-registration.js";
export type { Handover } from "./handover.js";
export { mountDeck, type MountOptions, type MountedDeck, type ShownControl } from "./runtime.js";
export { liveWorld, type Connection, type KeptStore, type LiveWorldOptions, type RunRequest, type World } from "./world.js";
export { HOLD_MS, IMAGES_PER_SECOND, controlId, describeDeck, type Control, type ControlImage, type DeckDescription, type Frame, type KeyControl, type SliceControl } from "./surface.js";
export { STREAM_DECK, STREAM_DECK_PLUS_XL, deviceFacts, type CommonDeviceFacts, type DeviceFacts, type DeviceType } from "./device.js";
export { MissingSecretError, noSecrets, type SecretStore } from "./secret-store.js";
export * from "./draw/index.js";

export { type RetirementReport, type KeptReceipt, type ReactionHistory, type ReactionHistoryUnavailableCause } from "./reaction-history.js";
