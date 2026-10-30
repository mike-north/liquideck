# Findings — 02 Slot and device discovery

**Hypothesis:** Every time a slot appears, the plugin learns its exact row and column, its controller type (key or dial), and the device's type and grid size, and that is enough to build the agent's map of owned positions with no other input (no camera, no photo).

**Verdict:** _pending — preparation done, hardware steps (1–5) not yet run_

## What we did
Preparation (no deck state touched):
- Scaffolded a throwaway plugin with `npx @elgato/cli create` (CLI 1.10.4, `@elgato/streamdeck` 3.0.4, `@elgato/schemas` 0.6.0) under `experiments/02-slot-and-device-discovery/exp02-slot-discovery/`, UUID `dev.liquideck.exp02-slot-discovery`. The wizard enabled developer mode and linked the bundle into the running Stream Deck app (7.6.0.23012).
- Replaced the template action with one generic `slot` action (`Controllers: ["Keypad","Encoder"]`, encoder layout `$A1`). On `willAppear` it logs the full payload plus what the SDK device store says about the device, and paints `r<row> c<col>` on itself (big SVG on keys; `$A1` title + value on the dial's touch-strip segment). Every other action event (`willDisappear`, key/dial/touch input, settings, title changes, property inspector) and every device/system event is appended as JSON lines to `experiments/02-slot-and-device-discovery/evidence/events.jsonl`. SDK trace logging is on, so the raw websocket messages land in the bundle's `logs/` folder as a second source.
- Built (`rollup`), type-checked (`tsc --noEmit`), validated the manifest (`streamdeck validate`), restarted the plugin, and read what the SDK reports at startup.

Hardware steps 1–5 of the brief: _not yet run_.

## What we learned

### Already observed at startup (plugin running, nothing placed on the deck)
Confidence: high; read from `evidence/events.jsonl` and the SDK trace log.
- Registration info (`streamDeck.info`) lists the device even though no slot exists yet: `{"id":"d83d232689df0412c97cd7644769d531","name":"Stream Deck + XL","size":{"columns":9,"rows":4},"type":13}`.
- `deviceDidConnect` arrives 58 ms after connect with `deviceInfo` identical to the above: `{"name":"Stream Deck + XL","size":{"columns":9,"rows":4},"type":13}`.
- `type` 13 maps to `DeviceType.StreamDeckPlusXL` in `@elgato/schemas` 0.6.0; the enum's doc string says "36 customizable LCD keys in a 9 x 4 layout, a touch strip, and 6 dials".
- `size` is `{columns: 9, rows: 4}` = the 36 keys only. The typings say so explicitly ("Number of action slots, excluding dials / touchscreens"). Dial count is **not** reported anywhere; it must be derived from `type`.
- The device `id` is an opaque 32-hex string (not a serial number as far as the SDK shows). Whether it is stable across unplug/replug is step 5's question.
- At the moment `connect()` resolves, the store already knows the device but reports `isConnected: false`; it flips to `true` on `deviceDidConnect`.
- Typing quirk: `streamDeck.info` is typed `Omit<RegistrationInfo,"devices">` but at runtime it still contains `devices`.

### Pre-answered from SDK source and docs (each item "from docs, to verify" on hardware)
- **Coordinates per slot** — from docs, to verify: `willAppear` payload (`SingleActionPayload`) carries `coordinates: {column, row}` (0-indexed) and `controller: "Keypad" | "Encoder"`; the event also carries `device` (the device id) and `context` (the slot instance id). For dials the typings say `row` is *always* 0 and you must look at `controller` to tell a dial from a key in row 0.
- **Multi-actions** — from docs, to verify: inside a multi-action the payload is `MultiActionPayload` with `isInMultiAction: true`, `controller: "Keypad"` and **no coordinates**; `KeyAction.coordinates` is typed `Coordinates | undefined` for that reason. The agent's map must tolerate slots with no position.
- **Device type vs model string** — from source: the SDK exposes only the numeric `DeviceType` enum, `size` and the user-editable `name`. No model identifier (the "20GAT9901"-style string a `.streamDeckProfile` manifest uses) exists anywhere in `@elgato/streamdeck` or `@elgato/schemas`; the docs' profile-format reference page is gone (404). So a `DeviceType → model` lookup table has to be baked in (and the Plus XL's model string has to come from experiment 05).
- **Replacing a slot with a built-in action** — from docs, to verify: the typings describe `willDisappear` as firing when an action "disappears from the Stream Deck due to the user navigating to another page, profile, folder, etc."; replacement is not mentioned. Expectation: `willDisappear` for that `context`, then nothing (the new action belongs to another plugin). The SDK's `actionStore` drops the instance on `willDisappear`.
- **Unplug / replug** — from docs, to verify: `deviceDidDisconnect` carries only `device` (the id); `deviceDidConnect` carries `deviceInfo`. The devices guide says "the keys/encoders can still be visible in the Stream Deck app while the hardware is disconnected", which suggests **no `willDisappear`** on unplug and possibly **no `willAppear`** on replug — meaning the plugin might have to redraw from its own cache. This is the item most likely to surprise.
- **Profile model string candidates** — from desk research (lab manager's report, low confidence): community tools use `20GBX9901` for the Stream Deck + XL `Device.Model`; Elgato's HID part numbers disagree with the community tables for other models. Not testable here; experiment 05 confirms from a real export.
- **Disconnected devices in registration info** — from docs, to verify: `info.devices[]` "may include devices that are not currently connected"; already seen that the store reports `isConnected: false` until `deviceDidConnect`. Step 5 checks what the list looks like after an unplug.
- **`deviceDidChange`** (Stream Deck ≥ 7.0) — from docs, to verify: fires when a device's name or size changes; a rename in the app should produce it.
- **Enumerating owned slots without events** — from source: `streamDeck.actions` (all visible actions of this plugin), `SingletonAction.actions` (visible instances of one action), and `Device.actions` (visible actions per device) are enumerable at any time, each yielding `{id, manifestId, device, coordinates, controller}` via `toJSON()`. So the map can be rebuilt by enumeration, not only by replaying `willAppear`.
- **Painting** — from source: keys take `setImage` (SVG/base64) and `setTitle`; dials take `setFeedbackLayout` + `setFeedback` (and `setTitle` for the layout title). The image/title are only honoured "when the user has not specified a custom image/title".

### Discoverable at runtime vs must be baked in
_(draft; to be finalised after hardware steps)_

| Discoverable at runtime | Must be baked in ahead of time |
|---|---|
| Device id, user-given name, `DeviceType` (13), key grid `columns × rows` (9×4) | Dial count per `DeviceType` (6 for 13) and touch-strip geometry |
| Each visible slot's `context`, `controller`, `coordinates` (keys and dials) | Profile-manifest model string per `DeviceType` |
| Whether a slot is inside a multi-action (no coordinates then) | Key pixel size (144 px on XL-class decks; not in the SDK) |
| Connect / disconnect / change of the device | Which `DeviceType`s to support at all (the enum is closed) |

## Evidence
- `experiments/02-slot-and-device-discovery/evidence/events.jsonl` — JSONL of every SDK event (startup records already present).
- `experiments/02-slot-and-device-discovery/exp02-slot-discovery/dev.liquideck.exp02-slot-discovery.sdPlugin/logs/` — SDK trace log (gitignored; copied into `evidence/` after the run).
- Camera stills: `experiments/02-slot-and-device-discovery/evidence/*.png` _(after the run)_.

## Camera orientation check (do first, before trusting any observation)
1. Open Photo Booth (or OBS Studio) with the "iPhone Camera" (Continuity Camera) as source; confirm the feed shows the Stream Deck + XL's 9×4 keys, 6 dials and touch strip.
2. Place the slot action on exactly one key: row 0, column 0 (top-left in the Stream Deck app canvas). It paints `r0 c0`.
3. Screenshot the feed. The lit key labelled `r0 c0` must be the top-left key *as the deck physically sits*. If it appears anywhere else, note the mapping (mirrored / rotated feed) and apply it to every later reading instead of trusting the raw image.
4. Keep that still as `evidence/00-orientation.png`.

## Test plan (steps 1–5 of the brief)
Preconditions: hardware token received; Stream Deck app frontmost via computer use; `events.jsonl` truncated to a fresh marker line; note the currently active profile name so it can be restored.

1. **Place the slot action on every key and dial.** Via the app's GUI, drag "Slot Discovery → Slot" onto all 36 keys and all 6 dials (a new, empty profile is preferable so the previous one is untouched; otherwise record what was there). Expected log: 42 `willAppear` records, 36 with `controller: "Keypad"` (rows 0–3, cols 0–8) and 6 with `controller: "Encoder"` (row 0, cols 0–5), all with the same `device` id.
2. **Self-painted positions.** Each key shows `r<row> c<col>`; each dial's touch-strip segment shows `dial r0 c<n>`. Record the full payload of one key and one dial verbatim in the findings.
3. **Camera verification.** Screenshot the camera feed; check every label matches its physical position using the orientation mapping from the check above. Tabulate any mismatch. Save as `evidence/01-all-slots.png`. Also press one key and rotate one dial to confirm `keyDown`/`dialRotate` carry the same coordinates.
4. **Replace one key with a built-in action.** Drop a built-in action (e.g. "Stream Deck → Create Folder" or "System → Website") onto key r1 c2. Record exactly which events arrive (`willDisappear` with which `context`/coordinates; anything else) and what `streamDeck.actions` enumerates afterwards. Then undo (put the slot back) and record the `willAppear`.
5. **Unplug and replug.** Pull the deck's USB cable (ask Mike if it cannot be done by software; a Thunderbolt-dock port toggle is acceptable), wait 10 s, plug back. Record the event sequence (`deviceDidDisconnect`, any `willDisappear`, `deviceDidConnect`, any `willAppear`), whether the device `id` is the same, and whether the labels are still painted on the keys without the plugin redrawing (check both the app canvas and the camera).

5b. **Plugin restart and app restart (cheap; added at the lab manager's request).** With all slots placed and painted: (i) `streamdeck restart dev.liquideck.exp02-slot-discovery`, record whether `willAppear` fires again for every slot, whether each `context` id is the same as before, and whether the keys went blank in between (camera). (ii) Quit and relaunch the Stream Deck app, record the same three things plus whether the plugin-set images survived the restart without a repaint (desk research says plugin-set images are not persisted across an app restart, elgatosf discussion #106; and `context` is "not guaranteed to persist across app cycles"). To tell "survived" from "repainted", temporarily make the repaint label distinct (e.g. append `*` on second appear) or diff the event timestamps against the camera still.
5c. **Sleep/wake (only if Mike agrees to put the Mac to sleep; it interrupts every session).** Sleep via the Apple menu, wake after 30 s, then press one key and turn one dial. Record whether `systemDidWakeUp` arrives, whether `keyDown`/`dialRotate` still arrive, and whether a `setImage` after wake reaches the hardware (camera). Desk research (elgatosf/streamdeck issue #157, Windows) says the app can keep the socket open yet stop delivering events after wake while silently consuming `setImage`; the reporter's workaround was `process.exit(0)` on wake (the app respawns the plugin in about 2 s). If not cheap, leave it as an open question.

Cleanup: remove the slot actions / delete the scratch profile, switch back to the previously active profile, confirm via camera, copy the trace log into `evidence/`, commit, then say "hardware released".

## Surprises
- `size` excludes dials (expected from the brief, confirmed from typings and the live payload); nothing in the SDK says "6 dials".
- `streamDeck.info.devices` is present at runtime despite the `Omit` in the type.

## Open questions
- Is the device `id` stable across unplug/replug and across reboots (it decides whether the agent can key its map by id)?
- Do slots fire `willDisappear`/`willAppear` on disconnect/reconnect, or does the plugin have to repaint blind?
- What is the Plus XL's profile-manifest model string (experiment 05)?
