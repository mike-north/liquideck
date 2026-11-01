/**
 * The LiquiDeck core runtime and authoring API.
 *
 * A user project authors buttons with `defineButton`: a button receives
 * `InputEvent`s and emits `RenderDescription`s, and all of its state lives
 * inside it. Surfaces (headless, simulator, the real deck) mount a
 * definition with `createButton` and drive it through those two channels.
 * A user project lays out its deck with `defineLayout`: the device, which
 * button sits at which `KeySlot`, and which source feeds which button, as
 * plain data every surface and tool reads. A key that changes over time
 * emits an `EffectDescription`: an `Effect` (core ships `pulse`; a project
 * writes its own with `defineEffect`) plus its parameters. Every surface
 * routes descriptions through one `createRenderScheduler`, which holds the
 * deck's frame budget and turns effects into `FrameDescription`s at a pace
 * the deck can take. A surface lays itself out from `deviceFacts`, and one
 * that paints pixels renders frames with `renderKeyImage`. A user project
 * reaches the outside world only through a source built on `defineSource`:
 * the client names its data's shape and how to fetch it, and the base gives
 * it a published JSON Schema, logging, one failure shape and a mock-shaped
 * `Source` that `createSource` mounts. A source's events reach a button as
 * input beside taps: the button declares the shape it `accepts`, the layout
 * binds the button to a source definition, and the surface that mounts the
 * layout supplies the live source through `bindSources`, so no button ever
 * names a client. On the deck nobody calls `refresh`: the surface hands its
 * live sources to a `createSourcePoller` ticked on the scheduler's clock,
 * which refreshes each on its client's cadence (`DEFAULT_CADENCE_MS` unless
 * the client names one), and the live button turns a failure into the
 * `Freshness` its `render` is handed, so a key keeps its last data marked
 * stale and no button writes how. Nothing here knows how to talk to a
 * device, and this package never imports the Elgato SDK.
 *
 * @packageDocumentation
 */

export { KEY_IMAGE_MS, MAX_BACKLOG_MS } from "./budget.js";
export { createButton, defineButton } from "./button.js";
export type { Button, ButtonDefinition, Freshness } from "./button.js";
export { STREAM_DECK_MOBILE, STREAM_DECK_PLUS_XL, deviceFacts, isDeviceType } from "./device.js";
export type { DeviceFacts, DeviceType } from "./device.js";
export { defineEffect } from "./effect.js";
export type { Effect } from "./effect.js";
export { pulse } from "./effects/pulse.js";
export type { PulseParams } from "./effects/pulse.js";
export type { InputEvent, KeyInput, TapEvent } from "./input.js";
export { renderKeyImage } from "./key-image.js";
export { defineLayout } from "./layout.js";
export type { BoundKeys, DeckLayout, FlowPlacement, KeyPlacement, KeyRegion } from "./layout.js";
export { createFlow, defineFlow, defineReducer } from "./flow.js";
export type {
  Act,
  ChildStates,
  Children,
  DialPressEvent,
  DialRotateEvent,
  Flow,
  FlowDefinition,
  FlowEvent,
  FlowInput,
  FlowKey,
  FlowSurface,
  FlowTapEvent,
  Reducer,
} from "./flow.js";
export type { FrameDescription, IconDescription, IconName, TextDescription } from "./frame.js";
export type { EffectDescription, RenderDescription } from "./render.js";
export { createSourcePoller } from "./polling.js";
export type { SourcePoller, SourcePollerOptions } from "./polling.js";
export { createRenderScheduler } from "./scheduler.js";
export type { RenderScheduler, RenderSchedulerOptions } from "./scheduler.js";
export { schemaViolations } from "./schema.js";
export type { DataOf, DataSchema, DataShape, ObjectSchema, ScalarKind, ScalarSchema } from "./schema.js";
export type { KeySlot } from "./slot.js";
export { DEFAULT_CADENCE_MS, createSource, defineSource } from "./source.js";
export type {
  DataEvent,
  FailureEvent,
  Source,
  SourceClient,
  SourceDefinition,
  SourceEvent,
  SourceLog,
  SourceLogEntry,
  SourceOptions,
} from "./source.js";
export { bindSources } from "./wiring.js";
