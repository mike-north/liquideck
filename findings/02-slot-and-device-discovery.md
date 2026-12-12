# Findings — 02 Slot and device discovery

**Hypothesis:** Every time a slot appears, the plugin learns its exact row and column, its controller type (key or dial), and the device's type and grid size, and that is enough to build the agent's map of owned positions with no other input (no camera, no photo).

**Verdict:** confirmed — every slot reports exact `{row, column}` + `controller` + device id, and the device reports type 13 / 9×4; the only things the SDK does not say (dial count, profile model string) must come from a lookup table keyed on `DeviceType`.

## What we did
- Throwaway plugin `dev.liquideck.exp02-slot-discovery` (`@elgato/cli` 1.10.4, `@elgato/streamdeck` 3.0.4, `@elgato/schemas` 0.6.0, Stream Deck app 7.6.0.23012, macOS 27.2) under `experiments/02-slot-and-device-discovery/exp02-slot-discovery/`. One `slot` action (`Controllers: ["Keypad","Encoder"]`, encoder layout `$A1`) that logs every SDK event as JSON lines to `evidence/events.jsonl` and paints `r<row> c<col>` on itself (SVG on keys; `$A1` title + value on the dial's touch-strip slice).
- Camera orientation check (OBS "Video Capture Device" = iPhone camera; Photo Booth mirrors, OBS does not): slot on r0 c0 only → appeared top-left in the feed. `evidence/00-orientation-r0c0-obs.jpg`.
- Created a throwaway "Profile 1", dragged the slot onto all 36 keys and 6 dials through the app GUI, checked every label through the camera, replaced key r1 c2 with the built-in System → Website action and put the slot back, restarted the plugin (`streamdeck restart`), quit and relaunched the app, had the tester unplug and replug the deck, then switched back to "Default Profile Mac" and deleted "Profile 1".

## What we learned
Confidence is high for everything below; each item is in `evidence/events.jsonl` (timestamps 2026-10-30T16:30Z–18:08Z) and the camera stills.

**Per-slot discovery**
- `willAppear` carries `payload.coordinates {column, row}` (0-indexed), `payload.controller` (`"Keypad"` / `"Encoder"`), `payload.isInMultiAction`, `settings`, `resources`, plus the event's `device` id and the slot's `context` (32-hex). All 42 positions were correct: keys rows 0–3 × cols 0–8, dials `controller:"Encoder"`, row 0, cols 0–5. Camera agreed on all 42 (`evidence/01-all-slots-obs.jpg`). No photo was needed to build the map.
- Every `willAppear` is followed by a `titleParametersDidChange` for the same context (fired because the plugin calls `setTitle`; it also carries coordinates).
- The SDK's `Action.toJSON()` gives `{id, manifestId, device:{id}, controllerType, coordinates, isInMultiAction}` for keys (no `isInMultiAction` for dials), so `streamDeck.actions` / `Device.actions` can rebuild the map by enumeration at any time, not only by replaying events.
- Context ids are stable: the same 42 ids survived plugin restart and a full app quit/relaunch, and re-dropping the slot on r1 c2 after the Website action was removed produced the **same** context id as before. (Elgato's docs say context "is not guaranteed to persist across app cycles"; in practice it did, for a saved profile.)

**Device discovery**
- Registration info (`streamDeck.info.devices`, present at runtime despite the `Omit` in the type) and `deviceDidConnect.deviceInfo` both report exactly:
  `{"id":"d83d232689df0412c97cd7644769d531","name":"Stream Deck + XL","size":{"columns":9,"rows":4},"type":13}`
  `type` 13 = `DeviceType.StreamDeckPlusXL`. The id was identical across plugin restart, app relaunch and USB unplug/replug.
- `size` is keys only. Nothing in the SDK reports 6 dials or the strip; that is derived from `type`.
- No model/part-number string, serial, or firmware is exposed anywhere (SDK source and runtime payloads). The `.streamDeckProfile` `Device.Model` string must be a baked-in lookup (community candidate for the + XL is `20GBX9901`, unverified; experiment 05's job).
- At `connect()` time the store already lists the device with `isConnected:false`; `deviceDidConnect` flips it (58 ms later on plugin restart, **5.3 s later on app relaunch**, see Surprises).

**Replacing a slot with a built-in action (step 4)**
- Dropping Website onto r1 c2 showed an "Are you sure you want to replace this action?" dialog; on confirm the plugin got exactly one `willDisappear` with that context and `coordinates {row:1,column:2}`; `streamDeck.actions` immediately enumerated 41. No other event. Re-adding the slot gave one `willAppear`.

**Lifecycle (step 5 and extras)**
| Event | What the plugin received | Keys afterwards |
|---|---|---|
| Plugin restart (`streamdeck restart`) | new process; `connected`; `deviceDidConnect` (+58 ms); 42 `willAppear` within 9 ms, same contexts | repainted by plugin |
| App quit | 36 `willDisappear` (keys only, in 5 ms) then the process was killed; **no** `willDisappear` for the 6 dials; no `deviceDidDisconnect` | deck blank, "elgato" on strip (`05b-app-quit-deck-blank-obs.jpg`) |
| App relaunch | new process; `connected` (devices `isConnected:false`); 42 `willAppear` within 10 ms at +180 ms while the store still said **not connected**; `deviceDidConnect` 5.3 s later | repainted by plugin |
| USB unplug → replug (9 s apart) | `deviceDidDisconnect` then `deviceDidConnect`, same id; **no** `willDisappear`, **no** `willAppear` | all 42 labels back without the plugin drawing anything (`05-after-replug-obs.jpg`) — the app re-sends its cached images |
| Switch profile away | 42 `willDisappear` (36 keys + 6 dials) in 3 ms; store empty | default profile's own keys |

**Discoverable at runtime vs must be baked in**

| Discoverable at runtime (from the SDK) | Must be baked in ahead of time |
|---|---|
| Device id (stable across restarts and replug), user-given name, `DeviceType` (13), key grid 9×4 | Dial count and touch-strip geometry per `DeviceType` (6 dials, 6 × 200×100 slices for 13) |
| Each visible slot's `context`, `controller`, `coordinates`, device, `isInMultiAction` | Profile-manifest `Device.Model` string per `DeviceType` |
| Connect / disconnect / change of the device; appear / disappear of slots on profile or page changes and on user replacement | Key image pixel size (144 px) and the fact that `size` excludes dials |
| Whole map by enumeration (`streamDeck.actions`, `Device.actions`) at any moment | Which `DeviceType`s to support (closed enum, 0–13) |

## Evidence
- `experiments/02-slot-and-device-discovery/evidence/events.jsonl` — 346 JSON records, every SDK event with full payloads; `"kind":"marker"` lines separate the plugin-restart and app-restart phases.
- `evidence/sdk-trace-current.txt` — SDK trace log of the last plugin process (raw websocket messages incl. registration info).
- Camera stills (OBS, un-mirrored): `00-orientation-r0c0-obs.jpg`, `01-all-slots-obs.jpg` (+ `01-all-slots-app.jpg` app canvas), `04-website-on-r1c2-obs.jpg`, `05b-app-quit-deck-blank-obs.jpg`, `05b-after-app-relaunch-obs.jpg`, `05-after-replug-obs.jpg`.

## Surprises
- **Unplug/replug is silent at the slot level.** Only `deviceDidDisconnect`/`deviceDidConnect` arrive; slots neither disappear nor reappear, and the app restores the last images on its own. The brief's guess that "the plugin probably has to redraw its whole state" is wrong for the images; the plugin only needs to redraw if its content changed while the deck was away.
- **Dials get no `willDisappear` on app quit** (keys do); they do on profile switch. Don't rely on `willDisappear` for teardown of dial state.
- **`willAppear` before `deviceDidConnect` on app launch**, by 5 s, with the device store saying `isConnected:false`. Code that gates drawing on "device connected" would miss the initial paint.
- Contexts were reused for the same position, even after replacement by another action, contrary to the docs' "not guaranteed" wording.
- Plugin-set images do not survive the app quitting (deck goes blank), but do survive a USB replug while the app runs.
- `titleParametersDidChange` fires for every `setTitle`, doubling the event volume at startup (84 events for 42 slots).

## Open questions
- Is the device id stable across a macOS reboot and across different Macs (it decides whether the agent can key its map by id)? Only restart/replug on one Mac was tested.
- Does a page change (vs profile change) fire `willDisappear`/`willAppear` for all slots the same way? Not tested (single-page profile).
- Sleep/wake event delivery (elgatosf/streamdeck issue 157) was not tested; it needs the Mac to sleep.
- Exact `Device.Model` string for the + XL (experiment 05).
