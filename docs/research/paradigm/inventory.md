> Kept as written for the assessment in `../paradigm-assessment.md`. Paths under `scratch/` refer to the worktree it was written in; they are not in the repository. Read on `main` at `aa2b7ae`.
>
> A record. It describes the model [PR 164](https://github.com/mike-north/liquideck/pull/164) deleted, so its concepts, exports and opportunities are not today's. The code in `packages/` is the authority now.

# LiquiDeck programming model: an inventory

Read-only assessment of the authoring model as it stands at `aa2b7ae` on
`worktree-paradigm-inventory`. Nothing outside `scratch/` was changed. The
code in section 4 was type-checked against this worktree's
`packages/core/src` with TypeScript 6.0.3 and the repository's strict
`tsconfig.base.json` (the files are in `scratch/snippets/`; `neg/neg.ts`
holds the mistakes quoted as N1 to N6). Nothing was run beyond `tsc
--noEmit`.

"Author" below means the agent writing a user project: `src/sources/`,
`src/flows/`, `src/buttons/`, `src/layout.ts` and `test/`.

---

## 1. Concepts an author must know

There are 22 ideas. "Taught" means deck-kit's agents or skills say it.
"Exercised" names the user-shaped code that uses it: the sample deck
(`examples/sample-deck`), the `counter-only` fixture, a scenario's
`change/`, or the run-03 snapshot (`packages/testing/test/run-03`).

| # | Concept | What it is for | Symbols | Layer | Taught by deck-kit | Exercised |
|---|---|---|---|---|---|---|
| 1 | Layout and placement | Says which thing sits on which control | `defineLayout`, `DeckLayout`, `KeyPlacement`, `KeySlot`, `STREAM_DECK_PLUS_XL` (`layout.ts:48-67,156-163,347-356`) | 4 | Yes: `build-a-key/SKILL.md:77`, `designer.md:14`. `defineLayout` is never named | `sample-deck/src/layout.ts:43-66`, every fixture |
| 2 | A button with its own state | A key that keeps a value between presses | `defineButton`: `initialState`, `onInput`, `render` (`button.ts:76-129,163-167`) | Filed as presentation (`layers/src/layers.ts:39-40`) but it holds UI state | One sentence, no example (`build-a-key/SKILL.md:73`, `designer.md:12`) | `counter.ts`, `toggle.ts`, `attention.ts`; `fixtures/counter-only`; `scenarios/add-toggle` |
| 3 | Frames | What a key or strip draws | `FrameDescription` = `TextDescription` \| `IconDescription` \| `RingDescription` (`frame.ts:20-125`); `IconName` is only `"bell"` (`frame.ts:37`); text has no colour (`frame.ts:20-24`) | 3 | Only the ring, through examples (`build-a-key/SKILL.md:33-39,55-61`). Text and icon frames are not named | All three kinds in the sample deck |
| 4 | Effects | A key that changes over time | `EffectDescription` (`render.ts:44`), `pulse`, `PulseParams`, `defineEffect`, `Effect` | 3 | **No.** No mention of `pulse`, `effect` or `defineEffect` in `deck-kit/agents` or `deck-kit/skills` | `attention.ts:25-32`, `omnifocus-counts.ts:34`. Nothing user-shaped uses `defineEffect` |
| 5 | Press gestures | Tap against hold | `TapEvent`, `HoldEvent` (`input.ts:38,55`), `LONG_PRESS_MS` = 500, which is fixed (`press.ts:25`) | 2/3 | Yes for `hold` (`build-a-key/SKILL.md:32`) | `omnifocus-counts.ts:31`, `test/omnifocus-open.test.ts` |
| 6 | Sources | The one way to reach the outside world for data | `defineSource` with `name`, `shape`, `cadenceMs`, `secrets`, `fetch` (`source.ts:49-104,243`); shape kinds, `"date"`, `"x?"`, list tuple (`schema.ts`) | 1 | Yes (`curator.md:12,32`, `build-a-key/SKILL.md:16`) | `sample-deck/src/sources/*` |
| 7 | Data reaching a key | Feeding a key from a source | `accepts` on the definition, `source:` on the placement, `DataEvent` in `onInput` (`button.ts:87,116`) | 2/4 | Yes (`build-a-key/SKILL.md:26,77`) | `overdue-count.ts`; `scenarios/add-overdue-count` through the `defineButton` form |
| 8 | Data button | A key whose state is only its last data | `defineDataButton`: `accepts`, `actions`, `onPress`, `render(data \| undefined, freshness)` (`data-button.ts:44-96,132-146`) | 3 | Yes, with an example (`build-a-key/SKILL.md:26-41`) | `overdue-count.ts:17-23`; run-03 `past-due.ts` and its two siblings |
| 9 | Data button set | Keys that differ only in their field and their own data | `defineDataButtonSet`: `kind`, `buttons`, `onPress(press, act, entry)`, `render(value, freshness, entry)` (`data-button-set.ts:183-219`) | 3 | Yes, with an example (`build-a-key/SKILL.md:43-65`) | `omnifocus-counts.ts:23-36` |
| 10 | Freshness | How stale data reaches what a key draws | `Freshness.stale` (`button.ts:49-57`); `undefined` before the first data in a data button | Runtime-owned | Yes (`build-a-key/SKILL.md:67`) | Overdue key, rings, cascade home |
| 11 | Actions and sinks | What a press does to the outside world | `actions: { name: kind \| "none" }` (`actions.ts:47`), `act`, a plain function exported from `src/sources/`, bound in the placement's `actions:` | 2 declares, 1 performs, 4 binds | Yes (`designer.md:12`, `build-a-key/SKILL.md:16,69,77`) | Rings, AV dial, cascade |
| 12 | Sink failure | A failed action is logged and never reaches the key | `SinkLog`, `SinkFailure` (`wiring.ts:104-139`); tests use `failing` and `failed` | Runtime-owned | Yes (`curator.md:32`, `build-a-key/SKILL.md:16,83`) | Not in the sample deck. Only run-03's test and deck-kit |
| 13 | Flow | State that changes what an input does | `defineFlow`: `initialState`, `onEvent`, `surface`, `accepts`, `actions` (`flow.ts:312-376,406-415`) | 2 | One paragraph with no example (`build-a-key/SKILL.md:20`); the value-or-mode rule (`designer.md:13`) | `av-dial.ts`, `task-cascade.ts` |
| 14 | Children and routing | Composing reducers inside a flow | `children`, `route`, `defineReducer`, `level`, `ChildStates`; sinks nested by child name; the child reduces first, then the parent (`flow.ts:551-562`); children never hear data (`flow.ts:177,551`) | 2 | Only the word "children" (`build-a-key/SKILL.md:20`). `route`, `level` and `defineReducer` are not taught | `av-dial.ts:24-27`. Nothing user-shaped uses `defineReducer` |
| 15 | Dial placement and strip | A flow owns a dial and its strip slice | `DialPlacement` (`layout.ts:101-104`), `RotateEvent`, `PressEvent` (`flow.ts:74,93`), `FlowSurface.strip` | 4/2 | Half a sentence (`build-a-key/SKILL.md:77`) | `av-dial.ts`; layout `flows[0]` |
| 16 | Region borrowing | A flow covers keys and gives them back | `RegionPlacement` with `home` and `region` (`layout.ts:120-125`), `KeyRegion`, `HOME_KEY` (`flow.ts:170`), `KeyTapEvent.key` (`flow.ts:116-121`), `FlowKey` with `at`, `key`, `show` (`flow.ts:260-270`), the overlay rules (`legibility-phase.md:735-753`) | 4/2 | Half a sentence (`build-a-key/SKILL.md:77`). `"home"`, `FlowKey` and give-back are not taught | `task-cascade.ts`; layout `flows[1]` |
| 17 | Layer directories and check | Where each kind of file goes | `src/sources/`, `src/flows/`, `src/buttons/`, `src/layout.ts`; the `liquideck-layers` command (`layers/src/layers.ts:32-41`) | All | Yes (`build-a-key/SKILL.md:8`, `designer.md:22`) | `sample-deck/package.json` `check:layers` |
| 18 | Headless deck | Testing the layout as the deck runs it | `createHeadlessDeck`, `startHeadlessDeck`, `serving`, `mockSource`; `deck.key`/`dial`/`home`/`source`; `renders`, `rendered`, `shown`, `surfaces`, `fired`, `failed`; `advance`, `down`/`up`; `failing`, `real`, `secrets` (`testing.api.md:26-143`) | test | Yes, but the two places disagree (section 2, F4) | Every sample deck test except three |
| 19 | Unit surfaces | Testing one definition alone | `createHeadlessSurface`, `createHeadlessFlow` (`headless.ts:989,1027`) | test | No | `counter`, `toggle` and `attention` tests, `counter-only`, `add-toggle`. Nothing user-shaped uses `createHeadlessFlow` |
| 20 | Simulator | The design surface the user sees | `pnpm run dev`, `createSimulator`, `createStandIns` | test/dev | One clause (`build-a-key/SKILL.md:83`); prototypes (`designer.md:30`) | `sample-deck/test/simulator.test.ts` |
| 21 | Secrets | An API key a fetch needs | `secrets: [...]`, `FetchContext.secrets`, `liquideck-secrets set`, `userSecrets` | 1 | Yes (`curator.md:32`, `build-a-key/SKILL.md:16,83`) | Only run-03's source (`run-03/src/sources/omnifocus.ts:18`). Not in the sample deck |
| 22 | Cadence | How often a source is polled | `cadenceMs`, `DEFAULT_CADENCE_MS` (`source.ts:289`) | 1 | Yes (`curator.md:12,32`) | Only run-03 (`omnifocus.ts:17`). Tests read `source.cadenceMs` |

What the table shows:

- **Rows 2 to 16 are 15 ideas for "a thing on the deck".** Five
  definition forms express them (`defineButton`, `defineDataButton`,
  `defineDataButtonSet`, `defineFlow`, `defineReducer`, plus `level`),
  with four names for the input handler (`onInput`, `onPress`, `onEvent`,
  `route`) and two for the output (`render`, `surface`).
- **Deck-kit teaches the key side well and the flow side barely.**
  Effects, children, routing, `level`, the home key, `FlowKey` and
  give-back have no teaching at all. `build-a-key/SKILL.md:12` instead
  tells the agent to read the whole declaration file, which contains all
  130 core exports (section 3).
- **One placement constraint decides the model before any design rule
  does.** A dial takes only a flow (`layout.ts:101-104`). A key takes only
  a button or a home key (`layout.ts:48-67,120-125`). So "a value on a
  dial" is a flow, even though the rule is "a value is a button"
  (`legibility-phase.md:317-322`).

---

## 2. Forks

Each fork lists the ways to say one thing, how an author is meant to
choose, and what tells them.

**F1. A key on data: `defineButton` with `accepts`, `defineDataButton`, or `defineDataButtonSet`.**
- `defineButton` with `accepts` reduces `DataEvent`s itself
  (`button.ts:116,261-267`). The repository still uses this form in a
  scenario CI runs, `scenarios/add-overdue-count/change/src/buttons/overdue-count.ts:17-20`,
  with the very cast that ticket 20 was written to remove:
  `initialState: undefined as number | undefined`.
- `defineDataButton` (`data-button.ts:132`) and `defineDataButtonSet`
  (`data-button-set.ts:183`) are the other two forms.
- **How to choose:** "keeps nothing of its own" picks `defineDataButton`;
  "differ only in data" picks the set; "state of its own" picks
  `defineButton`.
- **Who says so:** `designer.md:12`, `build-a-key/SKILL.md:24-73` and
  `index.ts:9-14`.
- **Gaps:**
  - A key with neither data nor state, such as a launcher, fits no form.
    It must be a `defineButton` with a dummy `initialState`, or a
    `defineDataButton` with `accepts: {}` (section 4, item 1). Nothing
    teaches either.
  - A key that keeps a little state beside its data goes back to the
    first form, copying the data in (`legibility-phase.md:566-568`).
  - One set cannot show the same field twice (`legibility-phase.md:600-603`).

**F2. `define*` beside `create*`.**
- `createButton` (`button.ts:229`), `createFlow` (`flow.ts:512`) and
  `createSource` (`source.ts:435`) mount a definition at runtime. No user
  file calls them; only `testing`, `plugin` and `simulator` do (section 3).
- **What tells the author:** nothing marks them as the surfaces' own.
  Core's package doc describes both kinds in one paragraph
  (`index.ts:14-15,30,33,35,49,52`), and deck-kit tells the agent to read
  that file (`build-a-key/SKILL.md:12`).

**F3. Binding: placement fields beside `bindSources` and `bindActions`.**
- An author binds only through the placement: `source:` and `actions:`
  (`layout.ts:59,66,87,92`).
- `bindSources` and `bindActions` (`wiring.ts:67,223`) are what surfaces
  call. They are exported and documented as the author's "sibling" of the
  layout (`index.ts:33,49`; `legibility-phase.md:705-708`).
- **Inside the layout there are two forks.**
  - A key placement may leave `actions` out (`layout.ts:66`). A flow
    placement must write `actions: {}` even when nothing fires
    (`layout.ts:87`). Leaving it out is error N1: "Property 'actions' is
    missing … required in type 'DialPlacement'".
  - The same sink is bound once per key: `sample-deck/src/layout.ts:52-54`
    binds `open: openOmniFocus` three times.

**F4. Tests: two mounts, three ways to give data, five ways to read a key.**
- **Mounts:** `createHeadlessDeck` (`headless.ts:570`) or
  `startHeadlessDeck` (`headless.ts:958`).
- **Data:**
  - `sources: [mockSource(def, { data })]`
    (`sample-deck/test/omnifocus-counts.test.ts:21-22`);
  - `data: [serving(def, data)]` (`overdue-count.test.ts:22`);
  - `deck.source(def).serve(...)` and `.fail(...)`, or `failing: [def]`.
- **Reading a key:** `renders` (`omnifocus-counts.test.ts:29`),
  `rendered(kind)` (`overdue-count.test.ts:23`), `shown(...)`
  (`omnifocus-counts.test.ts:50`), `frames`, and `surfaces` for a flow
  (`av-dial.test.ts:28`). A flow has no `rendered`
  (`testing.api.md:67-79`).
- **The guidance contradicts itself.** `designer.md:15` says test on
  `createHeadlessDeck(layout)` and "supply a `mockSource` only to choose
  its data". `build-a-key/SKILL.md:81` and `curator.md:13` say
  `startHeadlessDeck(layout, { data: [serving(...)] })`. The sample deck
  does both.
- **Unit or deck:** `createHeadlessSurface(button)`
  (`counter.test.ts:12`) or `deck.key(button)`. Nothing says when to use
  which.

**F5. Where state goes: button reducer, flow reducer, or child reducer.**
- **The rule:** "state that only changes a value stays in a button; state
  that changes what an input does goes in a flow"
  (`legibility-phase.md:317-322`; `designer.md:13`;
  `build-a-key/SKILL.md:20`).
- **Where it fails:**
  - The attention key's tap changes what the next tap does (acknowledge,
    then ask again) and it is a button (`attention.ts:25-32`).
  - A dial that only changes a value cannot be a button at all, because
    dials host only flows (`layout.ts:101-104`).
- **The result:** the rule and the placement rules disagree, and the
  placement rules win.

**F6. Inside a flow: write the logic, or compose `level` through `children` and `route`.**
- Section 4, items 5a and 5b, give the same dial both ways.
- `level` is offered beside `pulse` (`legibility-phase.md:347-352`).
- Nothing says when a child is worth it. The child form costs a dummy
  state, an identity `onEvent` and a constant `route`.

**F7. Reducer handler names.**
- One idea, "an event in, a new state out", has four names:
  - `onInput(state, event, act)` (`button.ts:116`);
  - `onPress(press, act)` (`data-button.ts:77`), which returns nothing;
  - `onEvent(state, event, act)` on a reducer (`flow.ts:205`);
  - `onEvent(state, event, act, children)` on a flow (`flow.ts:361`).
- Output has two names: `render(state, freshness)` (`button.ts:128`) and
  `surface(state, children, freshness)` (`flow.ts:375`).
- What a key or a slot shows comes as either type:
  - `render` returns a `RenderDescription`, which may be an effect;
  - `surface.home`, `strip` and `FlowKey.show` are `FrameDescription`
    only (`flow.ts:269,283-295`). An effect there is error N2: "Type
    '"effect"' is not assignable to type '"text" | "icon" | "ring"'".

**F8. A temporary screen: an overlay flow, or a button's own state.**
- The cascade's "confirm" step is a flow over a region
  (`task-cascade.ts:23,51-55`).
- A one-key confirm ("tap again to confirm") is a button with state.
- The rule (F5) does not separate "borrow other keys" from "change this
  key". So a confirm that touches one key could be written either way.

**F9. Addressing a key.**
- **In the layout:** by slot.
- **In a headless test:** by button, or by slot when the button is placed
  twice (`headless.ts:358`; `legibility-phase.md:793-797`).
- **For stand-ins:** by slot, dial number or home slot
  (`wiring.ts:153-194`).
- **For sources:** by name string (`wiring.ts:46-50`).
- **On the simulator:** by slot only, with other verbs: `click`, not
  `tap`; `displayed`, not `shown`; `pressDial`, not `press`
  (`simulator.api.md:25-41`).

**F10. Sources and actions are written differently.**
- A source is a definition object (`defineSource`, `source.ts:243`).
- An action is a bare function (`curator.md:12`; `build-a-key/SKILL.md:16`).
- A sink that needs a secret will need `defineSink` someday
  (`legibility-phase.md:852-858`). That adds a third form beside the
  plain function and the source.

---

## 3. Public surface an author never needs

`@liquideck/core` exports 130 symbols (`core.api.md`). No file under
`examples/`, `fixtures/`, `scenarios/` or `run-03/` imports any of the
runtime values below. The three surfaces each import the same set of
mount functions:
- `testing/src/headless.ts`: `BLANK_KEY`, `bindActions`, `bindSources`,
  `createButton`, `createFlow`, `createOverlay`,
  `createRenderScheduler`, `createSourcePoller`, `deviceFacts`,
  `isLongPress`, `placedSlots`;
- `plugin/src/adapter.ts`: the same, plus `renderKeyImage` and
  `renderSliceImage`;
- `simulator/src/simulator.ts`: the same, minus `placedSlots`, plus
  `KEY_IMAGE_MS`.

**core: runtime values only surfaces use (19).**
- `bindActions`, `bindSources` (`wiring.ts:67,223`)
- `createButton`, `createFlow`, `createOverlay`, `createRenderScheduler`,
  `createSourcePoller`, `createSource` (the last only in
  `testing/src/mock-source.ts:22` and `stand-ins.ts:31`)
- `placedSlots`, `regionSlots` (`regionSlots` is used by no package
  outside core)
- `renderKeyImage`, `renderSliceImage`
- `isLongPress`, `isDeviceType`, `deviceFacts`
- `KEY_IMAGE_MS`, `MAX_BACKLOG_MS`, `DEFAULT_CADENCE_MS` (the last two
  are used by no package outside core)
- `schemaViolations`

**core: runtime types only surfaces use (about 40).**
- Live objects: `Button`, `Flow`, `Source`, `FlowInput`, `KeyInput`
- Overlay: `Overlay`, `OverlayChange`, `HeldSlot`
- Scheduling and polling: `RenderScheduler`, `RenderSchedulerOptions`,
  `SourcePoller`, `SourcePollerOptions`, `SourceOptions`
- Logs: `SourceLog`, `SourceLogEntry`, `SinkFailure`, `SinkLog`,
  `SinkOptions`
- Stand-ins: `ActionStandIn`, `DialStandIn`, `KeyStandIn`,
  `RegionStandIn`. Authors write their shape in tests but never name them.
- Placements: `Placement`, `KeyPlacement`, `FlowPlacement`,
  `FlowPlacementBase`, `DialPlacement`, `RegionPlacement`
- Device: `DeviceFacts`, `DeviceType`
- `SecretStore`, which `@liquideck/secrets` implements
- Schemas: `ObjectSchema`, `ArraySchema`, `ScalarSchema`, `DateSchema`,
  `DataSchema`
- Sinks: `ActionSink`, `ActionSinks`

**core: type machinery exported only because it appears in an inferred
signature (about 20).**
- Layout checks: `BoundKeys`, `BoundKeySource`, `BoundKeyActions`,
  `BoundFlows`, `BoundFlowSource`, `BoundSinks`, `FlowSinks`
- Actions: `Act`, `SinksOf`, `PayloadOf`, `NoEntries`
- Flows: `Children`, `ChildStates`, `ControlEvent`, `DialEvent`
- Frames: `GlowingFrame`, `UnlitFrame`
- Shapes: `ListShape`, `FieldValue`
- `LEVEL_ACTIONS` is not exported, and API Extractor warns about it
  (`core.api.md:436`).

**What an author does write (about 15 values, plus a few types to
annotate).**
- Values: `defineButton`, `defineDataButton`, `defineDataButtonSet`,
  `defineFlow`, `defineReducer`, `level`, `defineSource`, `defineLayout`,
  `defineEffect`, `pulse`, `STREAM_DECK_PLUS_XL`, `STREAM_DECK_MOBILE`,
  `HOME_KEY`.
- In tests: `LONG_PRESS_MS` (`omnifocus-open.test.ts:11`) and `BLANK_KEY`
  (`task-cascade.test.ts:8`).
- Types for annotations: frame and description types, `Freshness`,
  `DataOf`, `KeySlot`, the event types.

So roughly 60 of the 130 core exports (19 values and about 40 types) are
runtime that a deck's code should never touch. Another 20 are type
plumbing. Core's package documentation narrates the runtime path at
length (`index.ts:14-15,21-25,30-37,48-53`).

**Other packages.**
- `@liquideck/testing` (18 exports): the author needs most of it.
  `createHeadlessFlow` is used by no user-shaped code. `HeadlessSurface`
  and `HeadlessFlow` are named twice for what a key and a flow read
  (`testing.api.md:67-94`). `StandIns` and `createStandIns` exist for the
  simulator's tests.
- `@liquideck/simulator`: `mountViewer` is the page's own
  (`simulator/src/page/main.ts`). `createSimulator` is used by authors in
  one sample test.
- `@liquideck/layers`: `findLayerViolations`, `formatLayerViolation`,
  `layerRules` and `LAYERS` are the check's internals. An author uses
  only the `liquideck-layers` command.
- `@liquideck/plugin`: no exports (`plugin.api.md:5-7`). Authors use its
  CLI.
- `@liquideck/secrets`: `userSecrets`, needed only when a test names the
  real store (`build-a-key/SKILL.md:83`).

---

## 4. The cost of small things

**How lines are counted.** Imports, the `export const x = define…({`
line, an arrow function's opening line, and closing lines and braces are
set aside, as the rubric does (`legibility-phase.md:1048-1060`). "Lines"
are what remains, across the button or flow, the layout entry and any
source or sink it needs. ✱ marks a line that would read the same in any
deck, the rubric's plumbing. All of this compiles; it is
`scratch/snippets/src/`.

### 1. A key that runs a command

```ts
// src/sources/mail.ts
const run = promisify(execFile);                              // ✱ plain Node, as build-a-key:16 shows
export const openMail = () => run("open", ["-a", "Mail"]);

// src/buttons/mail.ts
export const mail = defineButton({
  initialState: null,                                         // ✱ a key with no state must invent one
  actions: { open: "none" },                                  // ✱ legibility-phase.md:571-573 counts this line as plumbing
  onInput: (none, _event, act) => { act.open(); return none; }, // half ✱: `return none`
  render: () => ({ type: "text", text: "Mail" }),
});

// src/layout.ts
{ slot: { row: 0, column: 0 }, button: mail, actions: { open: openMail } },
```

- **Lines:** 7, of which 3½ are plumbing.
- **Concepts (8):** sink, `defineButton`, `initialState`, `onInput`,
  `"none"` actions, `act`, a text frame, a key placement with a sink
  binding.
- **The other form** is `defineDataButton({ accepts: {}, actions, onPress,
  render })` (`snippets/src/buttons/small.ts:12-17`). It compiles and
  needs no source. It trades the dummy state for an empty `accepts`. No
  form says "a key that only fires".
- **What the key cannot show:** the app's icon. `IconName` is only
  `"bell"` (`frame.ts:37`), and a text frame has no colour.

### 2. A key showing one value from a source

```ts
// src/sources/weather.ts
export const weather = defineSource({
  name: "weather",                                            // ✱ run-02 counted this ("defineSource wiring")
  shape: { tempC: "number" },
  fetch: () => client.current().then((r) => ({ tempC: r.temp })),
});

// src/buttons/temperature.ts
export const temperature = defineDataButton({
  accepts: { tempC: "number" },                               // ✱ restates a field of the source's shape
  render: (data) => ({ type: "text", text: data === undefined ? "…" : `${String(data.tempC)}°` }),
});

// src/layout.ts
{ slot: { row: 0, column: 2 }, button: temperature, source: weather },
```

- **Lines:** 6, of which 2 are plumbing.
- **Concepts (7):** `defineSource`, shape kinds, `defineDataButton`,
  `accepts`, `undefined` before the first data, freshness (unread here),
  a placement with `source:`.
- **A silent mistake:** leaving `source:` off compiles (N4) and is not
  refused at mount. `wiring.ts` checks no `accepts` against a missing
  source, so the key shows `…` forever.

### 3. A toggle

```ts
export const toggle = defineButton({
  initialState: false,
  onInput: (on) => !on,
  render: (on) => ({ type: "text", text: on ? "on" : "off" }),
});
{ slot: { row: 0, column: 3 }, button: toggle },
```

- **Lines:** 4, none of them plumbing.
- **Concepts (5):** `defineButton`, state, `onInput`, a text frame, a
  placement.
- The model's best case. A hold flips it too, because `onInput` hears
  `hold` as well (`input.ts:73`).
- Another key cannot read this toggle's state. A button's state is its
  own (`button.ts:4-6`), and nothing in the model shares it. Two keys on
  one value need a flow region or a round trip through a sink and a
  source.

### 4. A key with a different tap and hold

```ts
// on its own state
export const tally = defineButton({
  initialState: 0,
  onInput: (n, event) => (event.type === "hold" ? 0 : n + 1),
  render: (n) => ({ type: "text", text: String(n) }),
});

// as two actions
export const startStop = defineDataButton({
  accepts: {},                                                // ✱ no stateless key form (F1)
  actions: { start: "none", stop: "none" },                   // ✱
  onPress: (press, act) => { if (press.type === "hold") act.stop(); else act.start(); },
  render: () => ({ type: "text", text: "timer" }),
});
{ slot: { row: 0, column: 5 }, button: startStop, actions: { start, stop } },
```

- **Lines:** 3 plus the layout line on state (none plumbing); 4 plus the
  layout line and two sinks as actions (2 plumbing).
- **Concepts:** those of items 1 and 3, plus `HoldEvent`.
- The threshold is fixed at 500 ms for every key (`press.ts:25`).
- A key a flow borrows cannot tell a hold from a tap: a hold arrives as a
  `tap` (`legibility-phase.md:487-491`).

### 5. A dial that changes a value

A button cannot sit on a dial (`layout.ts:101-104`), so this is a flow.

```ts
// 5a, the logic written in the flow
export const volume = defineFlow({
  actions: { set: "number" },
  initialState: 50,
  onEvent: (v, event, act) => {
    if (event.type !== "rotate") return v;                    // ✱ every reducer ignores what is not its own (flow.ts:195-197)
    const next = Math.max(0, Math.min(100, v + event.ticks));
    if (next !== v) act.set(next);
    return next;                                              // ✱
  },
  surface: (v) => ({ strip: { type: "text", text: String(v) } }),
});
{ flow: volume, dial: 0, actions: { set: setVolume } },

// 5b, with core's level
export const volume2 = defineFlow({
  children: { volume: level({ from: 50 }) },
  initialState: null,                                         // ✱
  onEvent: (none) => none,                                    // ✱
  route: () => "volume",                                      // ✱
  surface: (_none, { volume: v }) => ({ strip: { type: "text", text: String(v) } }),
});
{ flow: volume2, dial: 1, actions: { volume: { set: setVolume } } },
```

- **5a:** 8 lines, 2 of them plumbing. Concepts (7): flow, dial
  placement, `RotateEvent`, actions, `act`, `surface`/`strip`, a frame.
- **5b:** 6 lines, 3 of them plumbing. Concepts (10): add `children`,
  `level`, `route`, nested child sinks.
- **Against the target:** "the small one must cost about five lines"
  (`legibility-phase.md:321-322`). 5b has five lines in the file, three
  of them plumbing.
- **What the strip cannot do:** breathe. `strip` is a `FrameDescription`
  (`flow.ts:285`).

### 6. A mode or flow that borrows keys

```ts
export const presets = defineFlow({
  actions: { pick: "string" },
  initialState: false,
  onEvent: (open, event, act) => {
    if (event.type !== "tap") return open;                    // ✱ a key flow is typed to hear rotate and press too (flow.ts:130,361)
    if (event.key !== "home") act.pick(event.key);
    return !open;
  },
  surface: (open) => ({
    home: { type: "text", text: open ? "close" : "presets" },
    keys: open ? ["warm", "cool", "off"].map((key, column) => ({ at: { row: 0, column }, key, show: { type: "text", text: key } })) : [],
  }),
});
{ flow: presets, home: { row: 3, column: 0 }, region: { from: { row: 3, column: 1 }, to: { row: 3, column: 3 } }, actions: { pick: choosePreset } },
```

- **Lines:** 8, 1 of them plumbing. The `at`/`key`/`show` geometry in the
  `keys` line is half intent, half framework.
- **Concepts (11):** flow, region placement (`home`, `region`, `from`/`to`),
  `HOME_KEY` as the string `"home"`, `KeyTapEvent.key`, `FlowKey`,
  coordinates relative to the region, give-back by an empty `keys`,
  actions, `surface.home`, the overlay rules for covered keys.
- **Fixed costs:**
  - A home key is mandatory and may hold no button (`layout.ts:107-125`).
  - A flow's keys show frames only: no effects (N2) and no hold (item 4).
  - A flow is fed by at most one source (`layout.ts:92`).
- **The two placements exclude each other:** a flow is on a dial or on
  keys (`layout.ts:133`). "A dial that switches what a row of keys shows"
  cannot be written.

### 7. A second page, and getting to it

**Not possible.**
- `DeckLayout` has `device`, `keys` and `flows` and no page or layer
  (`layout.ts:156-163`).
- The profile generator writes one visible page (`plugin/src/profile.ts:184-187`).
- The app owns the swipe that flips pages (`BRIEF.md:84`).

The nearest thing is a flow whose region covers the rest of the deck,
with its home key as the page switch (`snippets/src/flows/small.ts:41-48`):

```ts
export const page2 = defineFlow({
  initialState: false,
  onEvent: (open, event) => (event.type === "tap" && event.key === "home" ? !open : open),
  surface: (open) => ({
    home: { type: "text", text: open ? "page 1" : "page 2" },
    keys: open ? [{ at: { row: 0, column: 0 }, key: "a", show: { type: "text", text: "A" } }] : [],
  }),
});
{ flow: page2, home: { row: 3, column: 8 }, region: { from: { row: 1, column: 0 }, to: { row: 2, column: 8 } }, actions: {} },  // ✱ actions: {} (N1)
```

That is 4 lines plus the layout line. What it loses against a page:
- **No buttons on the second page.** Every key there is a frame inside
  one flow's `surface`, with no state of its own and no effect.
- **One source for the whole page** (`layout.ts:92`).
- **No hold.**
- **Every key's logic is in one reducer.**
- **What sits underneath keeps running.** It stays mounted and fed while
  hidden (`legibility-phase.md:735-746`).

The phase exits on a deck "of seventy keys across several pages or
layers" (`legibility-phase.md:1104-1113`). The model cannot express that
deck today.

### Summary

| Small thing | Lines | Plumbing | Concepts | Possible? |
|---|---|---|---|---|
| Key that runs a command | 7 | 3½ | 8 | Yes, through a dummy state or `accepts: {}` |
| Key showing one value | 6 | 2 | 7 | Yes. A missing `source:` is silent |
| Toggle | 4 | 0 | 5 | Yes |
| Tap and hold differ | 4 (state) or 5 + sinks (actions) | 0 or 2 | 6 to 9 | Yes on keys; no on a borrowed key |
| Dial changes a value | 8 (5a) or 6 (5b) | 2 or 3 | 7 or 10 | Yes, only as a flow |
| Flow that borrows keys | 8 | 1 or more | 11 | Yes: mandatory home key, frames only, taps only |
| Second page | – | – | – | **No** |

---

## 5. Coherence

**The paragraph a newcomer could state today.** "A deck is a layout that
places definitions on controls. Sources poll data in. A definition turns
taps, holds, turns and data into new state, and fires named actions that
the layout binds to functions. A pure function of the state draws it, and
the runtime adds a stale flag. A key holds a button; a dial or a home key
with a region holds a flow; a flow can compose child reducers."

That paragraph is true, but it needs "a key holds a button; a dial … holds
a flow". So the newcomer learns two models joined at the placement, not
one. These are the disagreements.

**Names.**
- **`tap` means two event types.** `TapEvent` is `{ type: "tap" }`
  (`input.ts:38-40`). `KeyTapEvent` is `{ type: "tap", key }`
  (`flow.ts:116-121`).
- **`press` means two things.** `PressEvent` is a dial's short press
  (`flow.ts:93`). `onPress` on a data button receives a tap or a hold
  (`data-button.ts:77`).
- **The word `actions` means two things.** On a definition it is
  declarations: names and kinds (`button.ts:97`, `flow.ts:320`). On a
  placement or stand-in it is sinks (`layout.ts:66,87`; `wiring.ts:153-183`).
- **There are 14 event names:** `TapEvent`, `HoldEvent`, `PressEvent`,
  `RotateEvent`, `KeyTapEvent`, `DataEvent`, `FailureEvent`,
  `InputEvent`, `KeyInput`, `DialEvent`, `ControlEvent`, `FlowEvent`,
  `FlowInput`, `SourceEvent`. All are exported (`core.api.md`).
- **Three names for one source:** `SourceClient`, what the author writes
  (`source.ts:49`); `SourceDefinition`, what `defineSource` returns and
  the layout holds (`source.ts:167`); `Source`, the live one
  (`source.ts:394`). Buttons and flows have two each: definition and live.
- **The data shape has two field names:** `accepts`, a shape, on every
  definition; `kind`, one field's kind, on the set (`data-button-set.ts:183-191`).
  `legibility-phase.md:604-610` explains why, but a reader now holds both.

**Layers against files.**
- The four-layer story puts UI state in `flows/` and presentation in
  `buttons/` (`legibility-phase.md:209-215`; `layers/src/layers.ts:36-40`).
- **Buttons hold state anyway.** A `defineButton` is a reducer with
  `initialState` and `onInput` (`button.ts:99-116`). The doc's smallest
  reducer is the counter (`legibility-phase.md:310-312`), and it lives in
  `src/buttons/`.
- So "presentation" holds most of the deck's state, and the presentation
  layer is not the pure function the doc describes
  (`legibility-phase.md:495-496`).

**Which way data flows.** This part is consistent:
- data goes from a source to the layout to a definition;
- fired actions go from a definition to the layout to a sink;
- nothing comes back from a sink (`actions.ts:20-23`).

The exceptions are inside flows:
- **Children never hear data** (`flow.ts:177,551`).
- **A child cannot tell its parent anything.** The parent reads the
  child's state after the child has reduced (`flow.ts:551-562`).
- **A parent cannot set or reset a child.** There is no path for it.

A reader predicting a flow must know the child-first ordering, which
deck-kit never states.

**Where state lives.** It lives in six places, each correct on its own:
- a button's own state (`button.ts:235`);
- a data button's last data, held as its state (`data-button.ts:138-140`);
- a flow's state and its children's states (`flow.ts:522-529`);
- the runtime's `hasData` and `stale` per live button and flow
  (`button.ts:236-238`, `flow.ts:524-525`);
- a sink's own module, such as the open task list (`sample-deck/src/sources/tasks.ts:16-21,37-43`);
- the cascade's optimistic local copy of the tasks after `done`
  (`task-cascade.ts:53`).

No state is shared between placements, by design
(`legibility-phase.md:192-193`). As a result, two keys that show one
value (a toggle and its indicator, + and − around a level) have no
expression outside a flow region.

**How failure and staleness reach a key.**
- **A source's failure reaches it.** It comes as `stale`, plus
  `undefined` before the first data on a data button (`button.ts:268-272`,
  `data-button.ts:95`).
- **A flow's surface gets the same flag** (`flow.ts:375,539-543`).
- **A sink's failure never reaches a key.** It goes to the log only
  (`actions.ts:16-23`). A key cannot say "that didn't work". The
  cascade's row has already gone (`task-cascade.ts:53`) before the
  completion has run.
- **A thrown `onInput` leaves the state unchanged** (`button.ts:196-197`).
- **Three mistakes fail silently:**
  - a data key with no `source:` (N4);
  - a dial flow that returns `home` or `keys`, which is ignored (N6, and
    the drawing code reads only `strip` for a dial, `testing/src/headless.ts:740-744`);
  - a source a test never names, which becomes a quiet mock
    (`legibility-phase.md:766-775`; intended).

**How tests mirror the code.** The headless deck mirrors the layout well:
`deck.key(button)`, `deck.dial(flow)`, `deck.home(flow)`
(`headless.ts:358-380`). It diverges in four ways:
- the test library adds the five read paths and the three data paths of
  F4;
- the simulator speaks a third vocabulary, by slot only (F9);
- `createHeadlessSurface` mounts a button with no layout, so a test can
  pass while the layout never feeds the key (N4);
- a flow is read as `surfaces` of `FlowSurface`, not as keys, so a test
  of the cascade addresses region keys by slot (`task-cascade.test.ts:16-21,41-43`)
  while the flow addresses them by name.

---

## 6. Opportunities, ranked

Ranked by how much each would shrink what an author must hold, against
what it costs. These are directions, not designs. "Power lost" applies
Mike's test: if the framework took this concern away, would a deck lose
any capability?

**1. One definition for a thing on the deck.**
- **Evidence:** five forms (`button.ts:76-167`, `data-button.ts:44-146`,
  `data-button-set.ts:183-219`, `flow.ts:184-226`, `flow.ts:312-415`).
  Four handler names and two output names (F7). Two frame vocabularies
  (N2). The stateless key that fits none (item 1). The value-or-mode rule
  that the placement contradicts (F5).
- **Direction:** a definition says the state it keeps (none, its data,
  or its own), the inputs it handles, the actions it fires, and how it
  draws. The place decides which inputs arrive. A key with no state
  writes no state; a dial with one value is as small as a toggle.
  `defineDataButtonSet` remains a way to stamp out many keys from one
  definition.
- **Power lost:** none. Every current form is a special case. What would
  be lost is the reading signal: "the name at the top says the key keeps
  nothing" (`legibility-phase.md:552-556`). That should be kept by
  inference or by a field, not by a separate function.
- **Repository touched:** core (`button`, `data-button`,
  `data-button-set`, `flow`, `level`); the headless deck, simulator and
  adapter mounts; 7 sample-deck source files and 9 tests; `counter-only`;
  two scenarios; run-03; `build-a-key/SKILL.md` and `designer.md`. By
  count, `defineButton`/`defineDataButton`/`defineFlow` appear in about
  60 files, most of them framework tests. Large.

**2. Places that hold placements: regions and pages.**
- **Evidence:**
  - no page concept (`layout.ts:156-163`; `profile.ts:184-187`);
  - a flow's keys are frames inside one reducer, with no effects and no
    hold (`flow.ts:260-270`; `legibility-phase.md:487-491`);
  - a mandatory home key (`layout.ts:120-125`);
  - dial and key flows cannot combine (`layout.ts:133`);
  - one source per flow (`layout.ts:92`).
- **Direction:** a region or a page holds ordinary placements, which can
  be shown, hidden or swapped by state, instead of a flow re-implementing
  keys as frames. The cascade's task keys could then be buttons, and a
  second page would be a layout of placements. This is the step the
  whole-deck scenario needs (`legibility-phase.md:1104-1113`).
- **Power lost:** none. Power is gained (item 7 becomes possible). The
  overlay's guarantees (covered keys stay mounted, given back as they
  were; `legibility-phase.md:735-753`) are the part to keep.
- **Repository touched:** core `layout`, `overlay`, `wiring` and `flow`;
  all three surfaces; the profile generator (more than one page); the
  cascade and its test; deck-kit's flow guidance. Large, and it decides
  the shape of #1. Assess the two together.

**3. Take the runtime out of the authoring entry point.**
- **Evidence:** about 60 of 130 core exports are runtime or surface types
  (section 3). Each of the three surfaces imports the same mount functions
  and assembles the deck itself (`headless.ts:578-587`,
  `adapter.ts:282-336`, `simulator.ts:461-592`). Deck-kit sends the agent
  to read the whole `index.d.ts` (`build-a-key/SKILL.md:12`), whose
  package doc narrates `createButton`, `bindSources`, `createSourcePoller`
  and `createOverlay` (`index.ts:14-53`).
- **Direction:** a separate entry point for surfaces, or one shared
  "mount a layout" in core that the three surfaces call. The authoring
  entry then lists only what a deck writes.
- **Power lost:** none. No user-shaped file imports any of these (checked
  across `examples/`, `fixtures/`, `scenarios/` and `run-03`).
- **Repository touched:** core's `index.ts` and API report, and the
  imports of the three surface packages. No user code. Small to medium,
  and the cheapest win here.

**4. Actions: declared once, bound once.**
- **Evidence:**
  - each action is named three times: declaration, `act.x()`, and the
    placement's `actions:` (`omnifocus-counts.ts:30-31`, `layout.ts:52-54`);
  - the same sink is bound once per key (`layout.ts:52-54`);
  - `actions: {}` is required on flows and optional on keys (N1,
    `layout.ts:66,87`);
  - the `actions` line is already counted as plumbing
    (`legibility-phase.md:571-573`);
  - sinks are bare functions while sources are definitions (F10), with a
    `defineSink` already foreseen (`legibility-phase.md:852-858`).
- **Direction:** make the action as first-class as the source (a
  definition in `src/sources/`), and let a definition name the action it
  fires, with the layout overriding only when it means to. The
  compile-time check stays.
- **Power lost:** the layout's freedom to send one key's `open` to a
  different sink per placement. Real, but no deck written so far uses it.
  Test stand-ins (`real`, `failing`) keep working by matching names.
- **Repository touched:** core `actions`, `layout` and `wiring`; the
  headless and simulator stand-ins; every placement with `actions:`
  (about 40 files); `curator.md`; `build-a-key/SKILL.md`. Medium.

**5. A data shape said once.**
- **Evidence:**
  - `accepts` restates fields of the source's shape (item 2;
    `overdue-count.ts:18` against `task-counts.ts:18`);
  - `kind` on the set beside `accepts` elsewhere (`data-button-set.ts:183-191`);
  - run-02 restated the shape as an interface (`run-02.json`, plumbing
    `omnifocus.ts:43-45`).
- **Direction:** a key names the field it shows (or the source and the
  field), and the type comes from the source. The layer rule (buttons
  never import sources, `legibility-phase.md:690-691`) is about runtime
  imports, so a type-only reference or a field-name reference fits it.
- **Power lost:** a key that is fed by different sources with the same
  shape. Real, but small: today the check is structural, and any source
  whose data carries the fields fits (`button.ts:81-85`).
- **Repository touched:** core `schema`, `layout` and the data buttons;
  deck-kit; the sample deck's buttons. Medium. Overlaps #1.

**6. One test idiom and one surface vocabulary.**
- **Evidence:** F4 (two mounts, three data paths, five read paths, and
  contradictory guidance between `designer.md:15` and
  `build-a-key/SKILL.md:81`); F9 (simulator verbs and slot-only
  addressing); `createHeadlessFlow`, which no user-shaped code uses.
- **Direction:**
  - one mount that starts the deck, with data given as `serving`;
  - one way to read what a key or slot shows, by name or by slot;
  - the simulator's test API speaking the headless deck's words.
- **Power lost:** none in a deck. The look before the first data needs a
  way in, which exists today as `createHeadlessDeck`.
- **Repository touched:** testing, the simulator's API, all 9 sample-deck
  tests, two scenarios, `counter-only`, `scripts/evals` (truth comes from
  the headless deck, `legibility-phase.md:1185-1201`), deck-kit. Medium.
  The contradiction in deck-kit is a two-line fix on its own.

**7. Close the silent mistakes.**
- **Evidence:**
  - a data key with no source compiles and mounts (N4);
  - a dial flow's `home`/`keys` are ignored (N6);
  - `tap` has two shapes, and `press` two meanings (section 5);
  - a key flow's events are typed to include `rotate`/`press`/`hold`,
    which never arrive (`flow.ts:130,361`), so every key flow writes
    `if (event.type !== "tap") return state` (item 6).
- **Direction:** type the events and the surface by where the definition
  is placed, and refuse a key that accepts data with no source.
- **Power lost:** none.
- **Repository touched:** core types and `wiring`; a handful of tests.
  Small, and most of it falls out of #1 and #2 if those go ahead.

**What not to take away (real degrees of freedom).**
- **The stale look** is the deck's, not the framework's
  (`legibility-phase.md:557-560`; run-02's distance finding at
  `count-key.ts:24`).
- **The cadence per source**, and **the business logic in the client.**
- **The frame a key draws at zero or before data** is design.
- **Choosing a slot** is design.

None of the opportunities above touches these.
