# The programming model: an assessment

> **A record, not a plan.** This is the assessment that led to today's model. The decisions about
> the model are under "Decided", and [PR 164](https://github.com/mike-north/liquideck/pull/164) replaced
> the old model with it on 2026-11-03. "Today" below means the model that change deleted; the code in
> `packages/` is the authority now. The main corrections made on 2026-12-22, before this was
> merged, are marked; the counts and sentences that follow from them were changed to match.

Written 2026-11-02, on `main` at `aa2b7ae`. Read-only: no framework code changed.

**The question.** Is the programming model itself now the biggest lever on agent legibility and
fluency, and should we change it before we go further?

**The short answer.** Yes. Today's model holds up for three keys and breaks down for a whole deck.
A fresh agent built a realistic 69-key deck with it. `pnpm run check` stayed green, but in
the seven hard parts alone 18 behaviours from the ask were left out or changed, and 40% of the lines that matter are plumbing.
The agent named the same four missing pieces we found. A different model, "stores and views",
wrote the hard parts of the same deck at 83% intent in 60% of the lines, with every behaviour as
asked. Nothing is published yet, so the change costs only this repository. The decisions are
listed at the end.

## How it was assessed

1. **An inventory of today's model**
   ([`paradigm/inventory.md`](paradigm/inventory.md)). It lists every concept an author must hold,
   every fork, the public surface no deck needs, the least code for seven small things, and
   whether one mental model explains it all.
2. **A whole deck to build** ([`paradigm/whole-deck-ask.md`](paradigm/whole-deck-ask.md)). It
   covers a Stream Deck + XL in a user's own words: 69 keys over Work and Home, two modes that
   borrow keys, all six dials, and seven apps plus a clock. Every question is answered, and it
   gives the test data each app serves. Separate notes for the assessor
   ([`paradigm/whole-deck-notes.md`](paradigm/whole-deck-notes.md)) predicted where today's model
   would fall short, as limits X1 to X15.
3. **The deck built with today's model** by a fresh agent, through the eval harness, with the same
   tools, deck-kit and model as the OmniFocus runs 6–8. It took two turns, 41 minutes and
   US$8.20. Its closing report is
   [`paradigm/builder-closing-report.md`](paradigm/builder-closing-report.md).
4. **Three alternative models** ([`paradigm/alternatives.md`](paradigm/alternatives.md)): stores
   and views, statecharts, and entities and rules. Each has an API sketch. The same seven hard
   parts of the deck were written in all three, each with a test for the cascade and one for Night
   mode, and all of it type-checks. The lines were counted under the standard's rules, and today's
   model was measured the same way on the builder's real code.

## What we found

### Today's model is two models joined at the placement

The paragraph a newcomer could state today ([`inventory.md`, §5](paradigm/inventory.md)) needs
the clause "a key holds a button; a dial or a region holds a flow". Everything else follows from
that join.

- **22 concepts and 5 ways to define a thing on the deck:** `defineButton`, `defineDataButton`,
  `defineDataButtonSet`, `defineFlow` and `level`.
  - There are four handler names for one idea (`onInput`, `onPress`, `onEvent`, `route`) and two
    for output (`render`, `surface`).
  - There are 14 exported event types, and `tap` and `press` each mean two things.
- **A key that only runs a command fits none of the five forms.** It needs a dummy state.
- **An action is named three times:** in the declaration, in `act.x()`, and in the placement's
  `actions:`.
- **About 60 of core's 130 exports are runtime only.** Deck-kit tells the agent to read all of
  them.
- **There are no pages.** The deck at the scale the standard targets cannot be expressed.
- **Six mistakes fail silently**, N1 to N6. For example, a data key with no `source:` compiles and
  mounts.

### At scale, the plumbing grows and the couplings get dropped

The builder delivered 69 keys, 3,743 lines of `src/` and 133 passing tests. Measured by hand under
the standard's rules ([`alternatives.md`, §4](paradigm/alternatives.md)):

|                                                        | Today, measured                                   | Model A, sketched              |
| ------------------------------------------------------ | ------------------------------------------------- | ------------------------------ |
| Intent share, the seven hard parts (with sources)      | 61.2% (639 lines, 248 plumbing)                   | 82.7% (376 lines, 65 plumbing) |
| Intent share, whole deck, keys, state and layout       | 59.5%                                             | —                              |
| Asked behaviours in those parts not delivered as asked | 18 (17 from framework limits)                     | 0                              |
| Concepts used                                          | about 27 (20 of the 22, plus 7 workaround idioms) | 15 of 16                       |

**Where today's plumbing is.**

- **Definition boilerplate, about 155 lines.** There are 37 definitions, 36 `accepts`, 35
  `initialState` and 35 data merges. A key that only shows its data still keeps the data as state.
- **`layout.ts`, 50½ of 97 lines.** Every placement re-binds its sinks, and 25 keys are fed the
  clock only so they can choose their look.
- **`buttons/shapes.ts`, all 51 lines.** Every source's shape is written out again, so buttons can
  type their data without importing a source.
- **Time.** A clock source polls every second, and `now` is in every source's data. Timeouts are
  counted in source reports: "close the row after 20 s" became "after two OmniFocus reports",
  which is 30 to 60 s.

**What was dropped rather than plumbed.** The notes expected workarounds for state shared across
keys, such as a module acting as a store. Instead, the builder dropped the coupling:

- Night mode lights its own key and changes nothing else.
- Holding a light doesn't choose what dial 3 drives.
- The focus key and dial 6 are two separate timers. Each turns Do Not Disturb off on its own.
- The page key does nothing, and the swipe doesn't flip pages.

The builder's own summary names the four missing pieces: "a page-switch sink, a ticking clock
available to every key, state shared between keys, press-down and release events on a key".

The study first counted 19. One was struck out on review: a deck started on a Saturday does open on
Home, as asked ([`alternatives.md`, §4, item 3](paradigm/alternatives.md)). The sketch's 0 is by
reading, not by running; review also found it showed nine tasks where the ask allows eight, now fixed
in [`model-a-sketch.md`](paradigm/model-a-sketch.md).

**Five things it didn't report.** The most important one:

- **The page is chosen once, when the module loads.** The layout's default export is
  `startPage(new Date())`. `pack` evaluates the module once to write the profile, and the plugin
  evaluates it again when it starts. So a deck packed on one side of a weekend and started on the
  other can run one page on a profile written for the other. That is read from the code, not
  observed. The tests check `startPage(date)` and never the default export.

The other four:

- The applied Govee scene lives in a module-level map, so a scene shows as matching only if this
  plugin process applied it.
- Every Govee action fails until the Govee source's first fetch has loaded the API key.
- The past-due ring never breathes.
- The two focus timers both turn Do Not Disturb off, so the first to finish turns it off under the
  other.

**The share alone flatters today's model.** Dropping a coupling leaves fewer lines, and the
measure counts only lines that were written. My estimate before the build was 45%. The real 61%
is higher mostly because things were left out. The measure needs a "delivered" count beside the
share (decision 4).

### What a better model looks like

The three alternatives agree on most of the deck. They differ only in how state and time are
written.

|                          | Today                | A: stores and views                              | B: statecharts                                | C: entities and rules                                               |
| ------------------------ | -------------------- | ------------------------------------------------ | --------------------------------------------- | ------------------------------------------------------------------- |
| Concepts                 | about 27 in practice | 16                                               | 19                                            | 15, plus about 15 kind operations                                   |
| Intent share, hard parts | 61%                  | 83%                                              | 80%                                           | 84%                                                                 |
| Limits left of X1–X15    | 13                   | one dial drawing over all six touch-strip slices | as A                                          | as A                                                                |
| Power a deck loses       | —                    | none                                             | none; a plain value becomes a one-state chart | none while its escape hatch exists, which makes it two models again |

**Model A, stores and views, in a paragraph:**

- A deck is pages of keys and six dials.
- A key is a view. What it shows is a function of what it reads: sources' data, stores' state and
  the clock.
- A press returns things to do: actions, which reach the world, and messages, which change a
  store.
- A store is a small named reducer for one concern. It can ask to be woken at a time, or put
  itself back after a while with nothing sent.
- A row of a page can be a function of state, and that is how a mode borrows keys.
- The deck's style restyles every key by the role it declares.

There is no join at the placement. The same Night mode in each model:

```ts
// Today (the builder's deck): lights only its own key. Every other key
// calls atNight(now, …) itself (37 calls), with `now` from its own source.
export const nightMode = defineButton({
  accepts: clockShape,
  initialState: { now: undefined, until: undefined } as State,
  onInput: (state, event) => {
    if (event.type === "data") {
      const now = event.data.now;
      return {
        now,
        until: state.until && now < state.until ? state.until : undefined,
      };
    }
    if (state.until) return { ...state, until: undefined };
    return state.now ? { ...state, until: nextMorning(state.now) } : state;
  },
  render: ({ until }) => ring(COLOR.indigo, "☾", "night", until ? 1 : 0),
});

// Model A: one store, read by the deck's style, so every key and dial changes.
export const night = defineStore({
  name: "night",
  initial: off,
  on: {
    toggle: (state, _none, { now }) =>
      state.on ? off : { on: true, until: nextMorning(now) },
  },
  wake: (state) => state.until,
  woke: () => off,
});
```

**The cascade.**

- **Today** it is a 125-line flow:
  - the past-due ring is its home key, and each tap on it steps through all three lists;
  - task keys are routed by string name in a `switch`;
  - it closes after a count of OmniFocus reports.
- **In A** it is a store of 14 counted lines with five messages and `idle: 20 s`, and Work's second row is
  `(view) => taskRow(view) ?? launchers`. Each ring opens its own list. The launchers own nothing
  while they are covered, so nothing needs giving back.

The whole sketch is in [`paradigm/model-a-sketch.md`](paradigm/model-a-sketch.md).

**Why not B or C.**

- **B** makes states explicit, which helps only the cascade. Everywhere else it costs: three more
  concepts and charts with one state for plain values.
- **C** scores about the same as A only because of two built-in kinds. Taken as helpers built on
  stores, an optimistic write and a timer bring A to about 85%. Without them, C's power sits in its
  escape hatch, and every kind has exact meanings a reader must know.

### What it costs

> **Superseded; do not follow this sequence.** It keeps the old forms beside the new. "Decided" below
> chose a hard pivot instead, with no compatibility path, and
> [PR 164](https://github.com/mike-north/liquideck/pull/164) deleted the old model, moved the new one
> to the root imports and moved their callers in one pull request. The plan is kept as it was
> written.

Nine tickets, each landing green on its own, with the old forms beside the new until the last
([`alternatives.md`, §5](paradigm/alternatives.md)):

1. **Frames.** Text colour, size and label, icons, breathing, the strip look, and text that fits
   its key.
2. **Actions as definitions.** One name, a typed payload, and secrets declared on the action. This
   closes #118.
3. **The authoring entry point without the runtime.** About 60 exports move to a surface entry
   point.
4. **Views and the deck clock.** `key()`, `dial()`, `view.now` and `startDeck(deck, { at, data })`.
   Lands together with 7.
5. **Stores.** `defineStore` with `idle` and `wake`, and rows that are functions of state. Port the
   sample deck's cascade and dial.
6. **Pages.** `page()`, `showPage()` and `start(now)`, evaluated at mount. The profile generator
   writes every page with the six dials on each. The adapter learns the current page and switches
   pages.
7. **Style by role.**
8. **Helpers on stores.** An optimistic write and a timer, an enum kind in `DataShape`,
   `key({ read })` and `defineActions`.
9. **Remove the old forms.** `defineButton`, `defineDataButton`, `defineDataButtonSet`,
   `defineFlow`, `level`, regions, the overlay and `HOME_KEY` go. Rewrite deck-kit, the sample
   deck, the fixtures, the scenarios and run-03.

**What carries over:**

- sources, secrets, freshness, the poller and their tests;
- `serving`, and the headless deck as the eval's truth;
- the profile zip;
- the adapter's dial events;
- the layer check, with one rule changed: a key may import the source and action definitions it
  reads and fires;
- every scenario and its results, as the "before" numbers.

Tickets 1–3 don't depend on the model and help whichever we choose.

### What we are least sure of

1. **Pages on the hardware.** No one has checked that `switchToProfile(device, profile, page)`
   selects a page of the plugin's own profile on the + XL. No one has checked that a dial keeps
   its state across a flip either. Settling it is about an hour of your time on the device, like
   experiment 03. It is the only finding that needs the hardware.
2. **Whether a fresh agent keeps stores small.** Locality is what keeps A from becoming the global
   store we ruled out. To check, implement tickets 4–5 in the headless deck only. Then have a fresh
   agent write the three existing scenarios, plus one with Night mode and the cascade, against A's
   API alone.
3. **The counts.** One author wrote all three models, so A's 83% against C's 84% is within the
   noise. Today's 61% against A's 83% is not.

## Decisions for you

> **As asked on 2026-11-02; nothing here is a live request.** "Decided" and "Validated" below answer
> decisions 1 and 2. The rest, and the pull requests and tickets named here, are kept as they stood
> that day; look at the issues and pull requests themselves for where they are now.

1. **Adopt "stores and views" (model A) as the direction**, with the two helpers from C. If so, I
   draft it into `docs/legibility-phase.md`: the architecture section, the layer rule, and the
   sequence.
2. **Validate it first, or start building?** Validating means the experiment in (2) above: tickets
   4–5 in the headless deck plus a fresh-agent run. That costs about two tickets before we commit.
   Either way, tickets 1–3 can start now.
3. **The pages experiment on your deck** (about an hour). It can wait until ticket 6, but its
   answer decides how pages and the swipe work.
4. **Add a "delivered" count to the measure.** Count the asked behaviours a run delivers as asked,
   beside the intent share, so a deck can't score well by leaving things out. I'd make this part
   of the standard and back-score runs 6–8 and this build.
5. **Release PR 145.** It would publish an API we mean to remove. I recommend holding it until you
   decide on (1), then releasing after ticket 3, or not before the new model lands.
6. **Ticket 29** (research checkpoints, #150 and #151) is on hold. It is about deck-kit's research
   arc, not the model, so it can run beside this work. I recommend keeping it behind tickets 1–3.

Still open from before, unchanged: PRs 154 and 161 (run results) wait for your read.

## Decided

- **2026-11-02: JSX is decided in this phase, not after it.** Frames, the vocabulary of ticket 1
  that a view in ticket 4 returns, are where JSX would sit. So the form is settled before those
  tickets land, not afterwards (`BRIEF.md:45` had parked JSX as a fast follow). The validation run
  is an A/B test on the same model: frames as plain objects in one arm and JSX in the other. Both
  are scored on intent share, the reading test, the delivered count and a visual check of layout.
  JSX describes only what a key or strip shows, with no state, hooks or React dependency. The API
  simplification pass settles the element set and how the deck style applies to a tree.
- **2026-11-02: the vocabulary is data, UI state and the clock.**
  - **Data** is what the world says. It comes from a source, can be stale, and comes back after a
    replug, refetched rather than held.
  - **UI state** is anything else the deck must remember. Losing all of it on an unplug and replug
    is acceptable. It belongs to an owner: the deck, a container or a key factory. It lives as long
    as its owner is on the deck, and lasts until changed, expires, or is cleared by data.
  - **The clock** is the deck's one source of time. Every view reads it, and tests move it.
  - **The rule:** anything that changes the world and must later be undone lives in the world as
    data. UI state never owes the world anything. Under this rule the focus timer is data: its end
    time is written by an action and read back by a source.
  - **Pending writes are not UI state.** An action declares what it expects the data to become,
    and the framework shows that until the next report or a failure.
  - **"Store" is not used**, because it implies business data.
- **2026-11-02: one clock, quantized by default.** The deck exposes a single clock, and every timer
  derives from it: a delay that resolves after a given time, an expiry, the start of an
  animation, a toast's dismissal. By default each snaps to the clock's beat, so things started close
  together are visibly in step. Animations take their phase from the clock, not from when a key
  started (today `effect.ts:42` times each key from its own start). Exact timing is an explicit
  opt-out. The beat length is for the simplification pass to settle against the frame rate the
  deck sustains.
- **2026-11-02: the clock has a beat and a frame tick.**
  - Both come from one time base.
  - **The beat** (about ⅛ s, to be tuned) is when things happen: expiries, delays, a toast starting
    to leave, an animation's start.
  - **The frame tick** is how motion is drawn between those moments. It runs as fast as the deck
    sustains: about 15 fps across all keys, per experiment 01.
- **2026-11-02: animations are SVG, drawn at the root.**
  - What a control shows is a pure function of its props, data, UI state and the clock. Each frame,
    the root draws it with one `now`.
  - An animation is a component in the drawing. Nesting animations is nesting in the drawing, so
    there is no separate timing to define.
  - Motion is limited to what SVG expresses: rotate, translate, scale, opacity and clip.
  - The JSX elements are a curated subset of SVG, and a frame is values put into an SVG template.
  - So there is no canvas escape hatch. Even a game is many small positioned shapes.
  - The framework tracks which views read the clock, and redraws only those each frame.
  - It may precompile an animation's frames between the request and the beat it starts on. That is
    an optimisation, not part of the authoring API.

- **2026-11-02: JSX only.** The A/B came out even: JSX delivered 94.5–96.1% with an intent share of 83.0–85.4%, and objects 96.1–96.5% with 85.6–86.0%. Two ways to write the same deck is cruft, so a deck is written in JSX alone. The tree's node types stay as what JSX produces, but they aren't a second way to author.
- **2026-11-02: Hard pivot.** The old model is deleted rather than kept beside the new one: no compatibility subpath, aliases or shims. The new model takes the root import paths (`@liquideck/core`, `@liquideck/testing`). Users see it as the next early release, not a "v2".

## Validated

The validation is in `paradigm/validation.md`. Fresh builders built the whole deck four times on v2 (twice in JSX, twice in object form) and twice on today's model, and each build was graded and measured the same way.

- **Delivered:**
  - 94.5–96.5% of the ask on v2;
  - 83.9–86.7% on today's model.
- **Intent share:**
  - 83.0–86.0% on v2;
  - 53.0–58.5% on today's model.
- **Size:** about half the presentation code on v2.

This answers "Whether a fresh agent keeps stores small" above: no v2 builder reached for a global store, and the one build on today's model that delivered most did it through one. The reading test is near its ceiling on both models. Everything ran headless, so pages on the hardware were still open when this was written; `findings/08-device-checks.md` has the device session that followed. The architecture review in `paradigm/architecture-review.md` lists what the runtime needed before a device.
