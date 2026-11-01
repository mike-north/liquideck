# Candidate reducer shape, written before the build

Taken from "2. UI state" in `docs/legibility-phase.md`. The build runs
against this; `BENDS.md` beside it records every change the build forced.

## The shape

1. **Every piece of deck state is a reducer**: `initialState` and
   `onEvent(state, event) => state`, pure. A button is the smallest one;
   nothing about it changes.
2. **A flow is a reducer that also decides which slots exist at each
   step.** `defineFlow({ initialState, onEvent, surface })`, where
   `surface(state)` is pure and names the slots the flow occupies right
   now: keys (a position, an identity, a frame to show) and, for a flow
   that owns a dial, the frame on that dial's strip slice. The slots a flow
   does not name at a step are not its business.
3. **Events are one union**: a key tap (carrying the identity of the flow's
   key it landed on), a dial rotation (signed ticks, as the device sends
   them), a dial press, a data event from a source, a timer tick. The flow
   narrows on `type`, the way a button does.
4. **Composition with locality**: a flow composes another reducer by
   holding that reducer's state inside its own and forwarding it the events
   it wants it to see, Elm-style: `{ ...s, volume: level.onEvent(s.volume, e) }`.
   A parent sees a child only through the child's events and state.
5. **Sources stay outside**: a flow that shows data declares `accepts` and
   receives data events; the layout names the source. Same as a button.
6. **Actions are named, not imported**: a flow lists the actions it wants
   fired (`actions: ["complete"]`) and the layout binds each name to a sink
   from `src/sources/`. The design says "event in, new state out" and
   nothing about how a reducer fires an action; the candidate's guess is a
   third argument to `onEvent`, `act`, whose calls the runtime records
   during the reduce and performs after it, so the reducer stays a pure
   function of its arguments and replay can run with a recorder.
7. **Effects stay outside**: a flow's key may show an effect description
   like a button's; nothing animated is state.
8. **The layout gains flows beside keys**: `flows: [{ flow, dial?, source?,
   actions?, region? }]`. `region` is the rectangle of keys a flow may
   borrow; the flow's `surface` places keys relative to it, so the flow
   never knows where on the deck it sits. A slot a flow's surface covers
   shows the flow's key; when the surface stops covering it the key under
   it shows again, with its state intact, because the runtime never
   unmounted it.

## What the build will measure

- The mode-switching dial under (4): how many scrutinized lines, and
  which are intent, against the five-line target.
- The cascade under (8): what "intact" costs the author (predicted: nothing)
  and the runtime (predicted: an overlay in the simulator's slot table).
- Whether (4) survives contact: the prediction is that holding child state
  by hand is the line that goes over budget.
