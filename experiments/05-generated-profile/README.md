# Experiment 05 — generated profile (throwaway code)

Deliverable is `findings/05-generated-profile.md`; everything here is disposable.

## Contents
- `plugin/` — Elgato CLI scaffold (`streamdeck create`, driven via `expect`), rewritten to one
  `Slot` action (`com.liquideck.exp05-slot.slot`) for Keypad and Encoder that paints its own
  SDK-reported coordinates (`cX`/`rY` on keys; `dial N` / `dN` on the touch strip, layout `$A1`).
  Build: `cd plugin && npm run build`. Linked into the Stream Deck app with `streamdeck link`.
- `generate-profile.ts` — takes an UNZIPPED template profile and emits a `.streamDeckProfile`
  with the slot action on a chosen pattern and one built-in action elsewhere. Clones action
  entries by example from the template; the module comment documents the verified format.
- `test-generate.ts` — smoke test against the real export in `template/unzipped`
  (`node test-generate.ts`).
- `template/` — `Profile 1.streamDeckProfile` as exported by Stream Deck 7.6.0 for the + XL,
  plus `unzipped/` with its verbatim contents. This is the source of truth for the format.
- `generated/exp05.streamDeckProfile` — the output that was imported and camera-verified.
- `evidence/` — OBS frames and app screenshots, named in run order (see the findings note).
- `fixtures/assumed-template/` — the pre-export guess at the structure, kept only for comparison.

## Test plan (as run; see `findings/05-generated-profile.md` for results)
1. Camera orientation check: in the Stream Deck app, put one Slot on key (0,0) only; confirm the
   lit key is top-left in the iPhone Camera feed (Photo Booth / OBS).
2. Build the template in the app on the XL: a new profile "Exp05 template" containing one Slot
   on a key, one Slot on a dial, and one built-in Website action on a key. Export it via the
   app's UI into `template/Exp05 template.streamDeckProfile`; unzip into `template/unzipped/`.
3. Document the structure (file tree, top-level manifest fields, page manifest shape, device
   model string) in the findings note. Adapt `generate-profile.ts` if it differs from the fixture.
4. `node generate-profile.ts --template template/unzipped --out generated/exp05.streamDeckProfile`
5. `open generated/exp05.streamDeckProfile`; record every prompt the app shows.
6. On camera: confirm slots at (0,0),(8,0),(0,3),(8,3) and column 4 rows 0-3; dials 0,2,5 labelled;
   Website action at (1,1). Save a photo into `evidence/`.
7. Clean up: switch back to the original profile, delete "Exp05 template" and the generated
   profile in the app, remove the Slot placed in step 1.
