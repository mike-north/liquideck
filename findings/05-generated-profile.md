# Findings — 05 Generated profile

**Hypothesis:** Starting from one exported profile as a template, an agent can generate a `.streamDeckProfile` for the Stream Deck + XL that imports with one click and places each action (our own slot action on keys and dials, plus one built-in Elgato action) at exactly the intended position.

**Verdict:** pending — hardware not yet held; preparation only so far.

## What we did
Preparation (before holding the hardware token):
- Scaffolded a throwaway plugin under `experiments/05-generated-profile/plugin/` with one "slot" action registered for keys and dials that paints its own coordinates on itself, so placement can be checked on camera.
- Wrote `experiments/05-generated-profile/generate-profile.ts`, which takes an unzipped template profile and emits a new `.streamDeckProfile` with the slot action on a chosen pattern (four corners plus column 4; dials 0, 2, 5) and a built-in Website action at key (1,1). It clones action entries by example from the template rather than authoring them, so it needs no knowledge of any action's settings schema. The template structure it assumes is the brief's description (`fixtures/assumed-template/`) and is *unverified until exported*; a smoke test passes against that fixture.
- Test plan for the hardware session is in `experiments/05-generated-profile/README.md`.
- Before holding the hardware, aligned the assumed structure with the lab manager's desk research (`docs/research/elgato-hardware-and-prior-art.md` on the manager's branch): top-level `{UUID}.sdProfile/manifest.json` with `Device.{Model,UUID}` and `Version "2.0"`, pages at `Profiles/{pageId}/manifest.json` with `Controllers[{Type: Keypad|Encoder}].Actions["col,row"]`, and a per-placement `ActionID`. The generator now gives every clone a fresh `ActionID` and renames bare-UUID page folders as well as the `.sdProfile` profile folder. Community best guess for the + XL model string is `20GBX9901`; the real export decides.

## What we learned
- (pending hardware) Preparation-phase notes: the Elgato CLI's `streamdeck create` wizard is interactive only (no flags) but can be driven with `expect`; it enables Stream Deck developer mode and links the plugin as a side effect. `npx` refuses to run in this repo because the root `package.json` declares `devEngines` for pnpm, so the CLI was installed globally instead.

## Evidence
- (pending)

## Surprises
- (pending)

## Open questions
- (pending)
