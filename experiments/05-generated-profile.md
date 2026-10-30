# 05 — Generated profile

## Question
Can an agent write a `.streamDeckProfile` file from scratch that imports cleanly and puts actions exactly where it intended?

This decides whether a skill can lay out a user's deck for them instead of making them drag an action onto 36 keys.

## Hypothesis
Starting from one exported profile as a template, an agent can generate a profile for the XL that imports with one click and places each action at the intended position.

## Unverified going in
- A profile is a zip containing a top-level `manifest.json` (name, device model, pages) and one manifest per page.
- Each page manifest maps positions like `"0,0"` to an action: its UUID, its settings, and its state (title, image).
- The format isn't documented by Elgato, so export a real profile and template from it.
- The device model string the manifest needs can be taken from that export.
- A profile can include actions from other plugins, not just ours.

## Steps
1. Export a profile for the XL through the Stream Deck app, then unzip it and note its structure. Don't read Stream Deck's files on disk.
2. Generate a new profile that puts the experiment's own slot action on a chosen pattern of keys and dials, and a built-in action somewhere else.
3. Import it (open or double-click) and record any prompts.
4. Confirm through the camera that everything landed where intended.

## Done when
We have a known-good template, the XL's model string, and a yes or no on clean generation and import.
