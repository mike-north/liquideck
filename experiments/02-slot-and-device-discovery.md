# 02 — Slot and device discovery

## Question
When one generic "slot" action sits on many keys and dials, what does the SDK tell the plugin about each slot and the device it's on, and what has to be known ahead of time instead?

This decides how the agent gets its map of which positions it owns, without a camera or a photo.

## Hypothesis
Every time a slot appears, the plugin learns its exact row and column, its controller type (key or dial), and the device's type and grid size. That's enough to build the agent's map with no other input.

## Unverified going in
- Each slot reports its coordinates and controller type when it appears.
- The SDK gives a device type enum and grid size, not the model string a profile manifest wants. That would mean a small lookup table from type to model, built ahead of time.
- When the user drops a normal action over one of our keys, the plugin is told that slot went away.
- The deck will sit on a Thunderbolt dock and come and go with the laptop. On reconnect the plugin probably has to redraw its whole state.

## Steps
1. Put the slot action on every key and dial (by hand is fine for this).
2. Have each slot paint its own position on itself, like "r0 c3", and record what the SDK reported.
3. Check through the camera that every label is where it says it is. That's the numbered-keys demo, done without a photo.
4. Replace one key with a normal action and record what the plugin is told.
5. Unplug and replug the deck and record which events arrive and what's still on the keys afterwards.

## Done when
We have a list of what's discoverable at runtime and what has to be baked in ahead of time, plus the exact values the XL reports.
