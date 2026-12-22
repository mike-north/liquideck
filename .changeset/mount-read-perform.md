---
"@liquideck/core": minor
"@liquideck/testing": minor
---

A mounted deck can read a source and perform effects without a key. `MountedDeck.read(source)`
gives the reading a key's `view.data` sees, starting the source on the first ask,
and `MountedDeck.perform(effects)` runs effects through the same path a press does.
The test deck wraps them as `read` and `perform`, so a test of a source and its actions
no longer needs a deck of keys to observe the source or fire the action.

Three behaviours of the deck that already existed change with the shared path:

- A press after `stop` now throws, whatever it gives. Before, its effects were performed in full: an action started a run that nothing aborts, and a message or page still changed the deck.
- A press that shows a page no page has is refused before any of its effects, where its
  earlier effects used to start first.
- A run that resolves to effects that show a page no page has is logged and the whole set dropped.
  Before, the effects ahead of the bad page started, nothing was logged, and the refusal escaped
  the run's `then` as an unhandled rejection, which by Node's default crashes the plugin's deck worker.
  A message the run resolves to whose handler throws (or an effect of what it resolves to that otherwise throws once the effects ahead of it ran: a state's `expires`, an action's `expect`, a source name clash in an expected change) is logged as `the run of <action>: <why>`, instead of escaping likewise; the effects ahead of it have already run, and those after it are dropped.
