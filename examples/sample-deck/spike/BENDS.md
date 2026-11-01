# How the build bent the candidate

Kept beside `CANDIDATE.md`, in the order the build met each one. The
account on `main` (`findings/06-ui-state-spike.md`) is the deliverable;
this is the working log.

1. **Actions (candidate 6) held, and is the first thing the design lacks.**
   `onEvent(state, event, act)`; the runtime hands a recording proxy and
   performs the recorded calls after the reduce. Without it there was no
   way for a reducer to reach a sink at all.
2. **Manual child composition (candidate 4) costs the dial its budget.**
   `flows/av-dial.ts` forwards the rotate to the active level and writes
   the result back by hand: three plumbing lines (forward, guard, write
   back) around two of intent. Twelve scrutinized lines in all.
3. **Bend: runtime-held children with a route.** Added `children`,
   `route(state, event)` and a `children` argument to `onEvent` and
   `surface`. `flows/av-dial-2.ts` is then five scrutinized lines, all
   intent; the level became `defineReducer(...)`, six lines, reusable,
   and the kind of thing core should ship.
4. **Routing semantics had to be chosen.** The routed child reduces first,
   then the parent's `onEvent` sees the same event. So a parent reads a
   child's state (locality kept) but cannot see a child's events, and a
   child cannot be shielded from an event the parent routes to it: the
   level has to ignore `press` itself.
5. **Child sinks are bound nested** in the layout (`volume: { set }`),
   so the level says `act.set` and never knows it is the volume.
6. **The source base serves flat scalar records.** The task list travels
   as a JSON string in one field and the flow parses it: one plumbing
   line in the flow, plus a `Task` interface declared twice because a flow
   may not import a source even for a type (the layer check caught it).
7. **Type ceremony in the author's lines:** `as const` on a literal union
   returned through a spread, and on `type: "text"` inside `.map`, or the
   compiler widens them to `string`. Fragments, not whole lines.
8. **Region (candidate 8) held, with one wrinkle.** The flow places keys
   relative to the region's top-left and the simulator refuses a key
   outside it. The count key and the borrowed row had to share one
   rectangle (rows 0–1, columns 4–8), so "the key that is always there"
   and "the keys borrowed now" are the same list in `surface`.
9. **"Intact" cost the author nothing and the simulator an overlay table**
   (`simulator.ts`, ~140 lines): base buttons stay mounted and keep
   receiving their source's events while covered; uncovering re-shows
   their `render()`. An effect under the region restarts from time zero
   when uncovered: state intact, animation phase not.
10. **The simulator had none of the inputs.** Added `rotate`, `pressDial`,
    `displayedSlice`; a click on the knob is a press, the wheel and two
    arrows turn it one tick. No down/up, no 50 ms grid, no tick batching.
11. **A cleared key vanishes at once, a drawn key waits in the FIFO.** The
    spike's `clear` deletes the shown frame directly; on the device a
    blank is one more image. Visible in the screenshots taken mid-delivery.
12. **The strip slice is DOM text**, not an image through the FIFO, so the
    strip's share of the device's image budget is not modelled.
13. **Flows bind their sources beside `bindSources`**, which only knows key
    placements; a supplied mock for a flow's source is filtered out before
    `bindSources` sees it.
14. **Freshness never reached the flows.** A flow's surface has no stale
    flag; a failure event is dropped at the flow's door.
15. **Every tick fires the sink.** At the device's rate (up to 190 ticks/s)
    a real volume sink would be hammered; nothing in the shape coalesces.
