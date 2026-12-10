# Findings — 05 Generated profile

**Hypothesis:** Starting from one exported profile as a template, an agent can generate a `.streamDeckProfile` for the Stream Deck + XL that imports with one click and places each action (our own slot action on keys and dials, plus one built-in Elgato action) at exactly the intended position.

**Verdict:** confirmed — a profile generated from one exported template imported through `open` with a single "Install" prompt, was activated immediately, and every one of the 12 placements (8 slot keys, 3 slot dials, 1 Website key) landed exactly where intended, verified on camera.

## What we did
- Throwaway plugin `experiments/05-generated-profile/plugin/` (`@elgato/streamdeck` 3.0.4, Elgato CLI 1.10.4, Stream Deck app 7.6.0.23012, Node 24): one action `com.liquideck.exp05-slot.slot` for Keypad and Encoder that paints its SDK-reported coordinates on itself (`cN`/`rN` on keys; `dial N`/`dN` on the touch strip via layout `$A1`). Linked with `streamdeck link`.
- Camera: iPhone Continuity Camera through OBS ("Video Capture Device"), un-mirrored. Orientation check first: a Slot on key (0,0) of a fresh throwaway profile showed `c0 r0` top-left in the feed (`evidence/00-orientation-r0c0-obs.jpg`).
- Template: a new profile "Profile 1" built in the app GUI with one Slot on key (0,0), the built-in **Website** action on key (1,0) and one Slot on dial 0, then exported through Preferences › Profiles › ≡ › Export (a human did the export clicks; the app named the file after the profile). Unzipped into `experiments/05-generated-profile/template/unzipped/`.
- Generator `experiments/05-generated-profile/generate-profile.ts`: copies the unzipped template, clones the three example action entries by example (never authoring Settings), rewrites the page's position maps to the target layout with a fresh lower-case `ActionID` per placement, gives the profile and both pages fresh UUIDs (upper-case folder names, lower-case ids in manifests), sets `Name`, and zips. Smoke test `test-generate.ts` runs against the real export. Layout: Slot on (0,0), (8,0), (0,3), (8,3) and column 4 rows 0–3; Slot on dials 0, 2, 5; Website on (1,1).
- Import: `open generated/exp05.streamDeckProfile`. Verified on camera and on the app canvas, then deleted both throwaway profiles from Preferences › Profiles and confirmed the deck was back on "Default Profile Mac" on camera.

## What we learned

**Export format** (high confidence; the real export is committed at `experiments/05-generated-profile/template/`)
- A `.streamDeckProfile` is a plain zip:
  ```
  package.json
  Profiles/<PROFILE-UUID>.sdProfile/manifest.json
  Profiles/<PROFILE-UUID>.sdProfile/Profiles/<PAGE-UUID>/manifest.json   (+ empty Images/)
  Profiles/<PROFILE-UUID>.sdProfile/Profiles/<DEFAULT-PAGE-UUID>/manifest.json   (+ empty Images/)
  ```
- `package.json`: `{ AppVersion "7.6.0.23012", DeviceModel "20GBX9901", DeviceSettings null, FormatVersion 1, OSType "macOS", OSVersion, RequiredPlugins [plugin UUIDs] }`.
- Profile manifest: `{ Device: { Model "20GBX9901", UUID <device uuid> }, Name, Pages: { Current "00000000-0000-0000-0000-000000000000", Default <page uuid>, Pages [<page uuid>] }, Version "3.0" }`.
- Page manifest: `{ Controllers: [ { Type "Keypad", Actions {...}|null }, { Type "Encoder", Actions {...}|null } ], Icon "", Name "" }`. `Actions` is keyed `"col,row"`; dials are `"N,0"` on the Encoder controller. An empty controller has `Actions: null`, not `{}`.
- Action entry: `{ ActionID <lower-case uuid, unique per placement>, LinkedTitle true, Name, Plugin { Name, UUID, Version }, Resources null, Settings {}, State 0, States [ {...} ], UUID <action uuid> }`. Our plugin's key state carried `FontFamily, FontSize 12, FontStyle, FontUnderline, OutlineThickness 2, ShowTitle true, TitleAlignment "middle", TitleColor "#ffffff"`; the Website entry's `States` was `[{}]` and its `Plugin.Version` `"1.0"`.
- Folder names are UPPER-case UUIDs; the same ids are lower-case inside manifests. `Pages.Current` is the all-zero uuid in the export.
- The profile has two pages: the one listed in `Pages.Pages` holds the actions; `Pages.Default` names a separate, empty page (both controllers `null`). We left it untouched and the import was fine.

**Device model string** (high confidence): **`20GBX9901`** is the Stream Deck + XL, present both in `package.json` (`DeviceModel`) and the profile manifest (`Device.Model`). The community guess was right. The export also carries a `Device.UUID` (`f95502b1-…`); we kept it as exported and the import onto the same device worked. Whether a profile with another device's UUID or an empty one imports is untested.

**Generation and import** (high confidence; `evidence/10-…`, `11-…`, `12-…`, `13-…`)
- Clean generation: yes. Clone-by-example plus fresh ids was enough; nothing had to be authored by hand. The generated zip differs from the export only in `Name`, the three UUIDs, the position maps and the `ActionID`s.
- Clean import: yes. `open <file>` makes the app show exactly one dialog, "Are you sure you want to install this profile?" with Cancel / Install, over the main window. After Install the profile appears in Preferences › Profiles under the generated `Name` ("Exp05 generated") and **the app switches the device to it immediately** (the main window and the deck showed it within ~3 s; no page switch or second prompt). The brief's "imported but not activated" guess was wrong for 7.6.0.
- Placement: all 8 slot keys painted the expected `cN rN`, the Website globe sat at (1,1), and the strip showed `dial 0 / d0`, `dial 2 / d2`, `dial 5 / d5` on slices 0, 2 and 5 with the other slices blank. So `"col,row"` keys are 0-based, column-major as written, with (0,0) top-left, and dial N is the Nth slice from the left.
- Fresh profile and page UUIDs did not collide with the still-installed template; both coexisted in the Profiles list until deleted.
- Deleting a profile from Preferences › Profiles asks "Are you sure you want to delete the profile “<name>”?" (Cancel / Delete); deleting the active profile drops the device back to the default profile by itself.

**Automating the Stream Deck app** (medium confidence; one machine, one session)
- The profile dropdown, Preferences › Profiles "+" and the per-profile "≡" (where Export lives) are pop-up menus; background accessibility clicks are refused and, once a menu is open, the app answers no accessibility queries at all, so even full-screen clicks could not be verified. Creating the profile, and the export, needed a human click. Import via `open`, dragging actions onto keys/dials, the Install and Delete dialogs and the "−" button all worked unattended.
- The app also stalled for application-level accessibility twice with **nothing open**: once right after text was set into the action search field through accessibility (AXValue) and once while closing Preferences at the end. Window-level reads (screenshots, element lists) kept working; application-level queries (`System Events` `count of windows`, the tool's document check) timed out for minutes and a click plus Escape did not clear it. Quitting and relaunching the app fixed it, and saved profiles survived. Scrolling the action list and dragging worked fine instead of searching.
- Preferences stopped repainting in the background after the relaunch (the screenshot stayed on the General tab), while its clicks still took effect and the list contents were visible once the window was re-opened from the main window's Preferences button.

## Evidence
All under `experiments/05-generated-profile/`:
- `template/Profile 1.streamDeckProfile` — the exported template (3535 bytes); `template/unzipped/` — its contents, verbatim.
- `generated/exp05.streamDeckProfile` — the generated profile that was imported.
- `evidence/00-orientation-r0c0-obs.jpg` — orientation check; `10-import-prompt-install.jpg`, `10b-import-prompt-over-app.jpg` — the only import prompt; `11-generated-profile-obs.jpg` — camera after import (keys and strip); `12-generated-profile-app-canvas.jpg` — app canvas for the same state; `13-generated-profile-strip-crop.jpg` — strip close-up; `99-deck-restored-obs.jpg` — deck back on Default Profile Mac.
- `generate-profile.ts`, `test-generate.ts` (`node test-generate.ts` → `ok`), `fixtures/assumed-template/` (the pre-export guess, kept for comparison).

## Surprises
- The real format is `Version "3.0"` with a `package.json` beside a `Profiles/<UUID>.sdProfile/` tree, not the community-documented `Version "2.0"` with the `.sdProfile` at the zip root. The page tree and action entry shape matched the community docs closely enough that clone-by-example absorbed the rest.
- There is a hidden empty "Default" page per profile, separate from the visible page list.
- Import activates the imported profile at once; it is a one-click way to take over the whole deck.
- The app's accessibility tree can wedge with nothing visibly open, not just behind pop-up menus; a relaunch is the only fix found.

## Open questions
- Does import still work with `Device.UUID` empty or belonging to another device, and what happens with a different `Device.Model` (is the XL grid rejected on a + or silently clipped)? Matters for shipping one generated profile to many users.
- What does the app do with a profile whose `RequiredPlugins` are not installed (prompt, Marketplace redirect, or silent empty keys)?
- Does `Pages.Current` or a non-empty `Settings` need anything special when generating multi-page profiles? Only one visible page was exercised.
- Can import be triggered without the "Install" confirmation (e.g. a URL scheme or CLI), or is one click the floor?

## Addendum (2026-10-30, Ticket 4): Stream Deck Mobile, and a profile with no model string

Done during the Ticket 4 build (PR #30) with the production generator in `@liquideck/plugin`, Stream Deck app 7.6.0.23012, the "Stream Deck Mobile" phone app paired to it, seen and tapped through macOS iPhone Mirroring. No physical deck was attached.

- **A profile with `Device.Model` and `DeviceModel` omitted imports.** `open` on it raised one dialog, "On which device do you want to use this profile?", with a device dropdown preselected to "Stream Deck Mobile" (the only device paired at the time) and Cancel / **Install**. After Install the profile appeared under its `Name` and the phone switched to it at once, so the model string is not needed for import; omitting it costs one extra choice in the dialog instead of the direct "Are you sure you want to install this profile?" prompt a model-bearing profile gets. Evidence: `docs/images/mobile-profile-import-dialog.jpg`. That dialog's Install button is not exposed to accessibility and the click tool refused the window; a human clicked it. The dropdown is a pop-up menu, so it is also a human's job.
- **Stream Deck Mobile (device type 3)**: the app's canvas draws a 5 by 3 key grid for it, shown rotated on the phone in portrait (app row 0 is the phone's right-hand column, app column 0 the phone's top row). Without a subscription the phone unlocks only six keys, app rows 0–1 × columns 0–2; the rest carry a padlock. A 144 px base64 SVG key image renders fine on it. The device's `Device.Model` string is still unknown (no export taken); core's `deviceFacts(STREAM_DECK_MOBILE)` records the grid and leaves `profileModel` absent.
- **The counter worked end to end**: plugin installed by `open` (one Install click), profile imported as above, key (0,0) showed `0` on the phone and in the app, one tap showed `1`. Evidence: `docs/images/mobile-counter-0.jpg`, `docs/images/mobile-counter-1.jpg`.
- Left on the phone afterwards: the imported "sample-deck (Stream Deck Mobile)" profile, since switching back to "Default Profile" is a pop-up menu. The plugin stays installed.

### Addendum (Ticket 6)

The third import of the Mobile profile (no model string), with "sample-deck (Stream Deck Mobile)" and a "copy" of it already installed, landed as "... copy 1" and activated on the phone. The agent saw no "which device" dialog, but the tester was at the keyboard and reports clicking it before the agent looked, so the dialog is still expected and a human click still planned for.
