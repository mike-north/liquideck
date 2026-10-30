# Experiment 03 — working notes

Throwaway probe plugin. UUID `com.liquideck.exp03-dials`, one encoder action
`com.liquideck.exp03-dials.probe`. Build with `pnpm build`, link once with
`pnpm link`, restart after rebuilds with `pnpm restart`. All observed events
append to `events.jsonl` here; `node analyze.mjs` summarises it.

Workspace quirk: the root `package.json` declares pnpm through `devEngines`
with a semver range, which corepack rejects. Run pnpm with
`COREPACK_ENABLE_PROJECT_SPEC=0` in this repo.

## Dial-press sequence of layouts

| step | layout | what it tests |
|---|---|---|
| 0 | `layouts/pattern.json`, PNG 200×100, ticks every 10 px | full-slice coverage, orientation, sharpness (brief step 1) |
| 1 | same, PNG 400×200 fed into the 200×100 rect | whether the strip resolves more than 200×100 (1-px checker survives?) |
| 2 | same, inline SVG string | SVG accepted by `pixmap` |
| 3 | `layouts/items.json` | `text`, `pixmap` (file path), `bar`, `gbar`; rotation moves value |
| 4 | built-in `$B1` | title / icon / value / indicator keys of a predefined layout |
| 5 | `layouts/oversize.json`, rect 400×200 | does the app reject or clip a rect beyond 200×100 (XL slice-size probe) |

## Pre-answers from docs and typings — "from docs, to verify"

Source: `@elgato/streamdeck@3.0.4` and `@elgato/schemas@0.6.0` typings.

- **Slice size.** The layout schema says "Stream Deck +, 200 × 100 px" and
  the Encoder `background` image is "200 × 100 px and 400 × 200 px (@2x)".
  `@2x` strongly suggests the app renders layouts at 2× for a physical panel
  that is 400 × 200 per slice on the +. The schema mentions no XL-specific
  size; its rect maxima are 200 / 100. **To verify:** whether the XL slice is
  the same 200 × 100 logical canvas (the brief flags this as unconfirmed).
- **Device type.** The SDK knows the XL as `DeviceType.StreamDeckPlusXL = 13`,
  "36 customizable LCD keys in a 9 x 4 layout, a touch strip, and 6 dials".
  So the plugin can tell a + from a + XL from `device.type`. To verify in
  `events.jsonl` (`probe.connected`).
- **Layout items.** Exactly four types: `text`, `pixmap`, `bar`, `gbar`.
  `rect`, `key` and `type` are fixed at layout-definition time; everything
  else (value, colours, opacity, enabled, zOrder, font) is settable through
  `setFeedback`. Items on the same `zOrder` must not overlap. `zOrder` 0–700.
- **Pixmap sources.** A path inside the plugin folder, a `data:` base64 URI
  (PNG/JPEG), or an SVG string. To verify: SVG on the strip (step 2).
- **Built-in layouts.** `$X1`, `$A0`, `$A1`, `$B1`, `$B2`, `$C1`. `$A0` is
  "title at the top and a full-width image canvas beneath"; the custom
  `pattern.json` is used instead so the image can own all 200 × 100.
- **Text item with key `title`** is user-editable in the app and ignores the
  layout's font/colour/alignment; that is why the probe uses `label`.
- **Encoder events** (`api/events/encoder.d.ts`):
  - `dialRotate`: `{ ticks: number (±, clockwise positive), pressed: boolean }`
    plus `coordinates`, `controller: "Encoder"`, `settings`, `resources`.
  - `dialDown` / `dialUp`: payload has no extra fields.
  - `touchTap`: `{ tapPos: [x, y], hold: boolean }`. Coordinates are
    "relative to the canvas of the action", so x should be 0–200 and y 0–100
    if the canvas is the logical 200 × 100 slice. To verify: range of
    `tapPos`, and whether `hold` is a separate event or a flag on release.
  - There is **no swipe event type** in the SDK (`onDialDown`, `onDialUp`,
    `onDialRotate`, `onTouchTap` are the only encoder handlers). The brief's
    "swipes don't reach plugins" claim is consistent with the typings; to
    verify that a swipe produces no `touchTap` either.
- **`coordinates.row`** "will always be 0 for dials (Encoder)"; `column`
  should be 0–5 on the XL (6 dials). To verify.
- **Manifest `Encoder.TriggerDescription`** has `Rotate`, `Push`, `Touch`,
  `LongTouch` — so the app itself models four interactions, none of them a
  swipe.
- **Tick batching.** The typings say `ticks` is "the number of ticks the dial
  was rotated", which permits |ticks| > 1 per event when spinning fast. To
  verify with the histogram in `analyze.mjs`.

## From the lab manager's desk research (to verify on camera / in the log)

Source: `docs/research/elgato-hardware-and-prior-art.md` on branch
`claude/liquideck-project-management-b81c46` (commit 916ab51).

- + XL touch-strip slice is 200 × 100; six slices over a 1200 × 100 strip;
  plugins cannot draw across the whole strip. Step 0 (full-slice pattern) and
  step 5 (oversize rect) are the checks: does the 200 × 100 pattern reach the
  slice edges, and is a 400 × 200 rect rejected or clipped at the slice edge?
- Swipes: the device's flick report is consumed by the app for paging,
  reportedly only when the profile has two or more pages. Step 3 of the brief
  gains a variant: swipe with a single page, then add a second page and swipe
  again; note whether anything reaches the plugin or changes on the deck.

## Hardware run log (2026-10-30)
- Deck restored at 19:25Z: Profile 1 deleted from Preferences → Profiles (the list kept showing the deleted profile until the window was closed and reopened; a second "−" would have targeted Default Profile Mac, so always re-read the dialog text before confirming). Device back on "Default Profile Mac", camera-verified in `evidence/99-deck-restored-obs.png`.
- Plugin `com.liquideck.exp03-dials` is still linked (no actions on any profile); `streamdeck unlink com.liquideck.exp03-dials` removes it.
