# Findings — 01 Animation stress

**Hypothesis:** Animating every key plus the touch strip at a target frame rate, under CPU load, looks smooth to the eye.

**Verdict:** partly — one key or one row animates cleanly at every rate we could measure (up to the camera's 30 fps ceiling), but all 36 keys plus the strip only sustain about 15 fps; above that the Stream Deck app **queues** frames instead of dropping them, so the deck keeps a steady cadence but falls seconds behind the plugin, and CPU load lowers that ceiling to about 16 fps.

## What we did
- Throwaway plugin `experiments/01-animation-stress/` on `@elgato/streamdeck` **3.0.4** (`@elgato/schemas` 0.6.0, Elgato CLI 1.10.4, Stream Deck app 7.6.0.23012, Node 24.22.1 bundled with the app), linked with `streamdeck link`, one action (`Controllers: ["Keypad","Encoder"]`, custom layout with a single full-canvas `pixmap`) dragged onto all 36 keys and all 6 dials of a throwaway profile "Profile 1".
- The plugin re-reads `control.json` and runs a `setInterval` at the target fps; each tick calls `KeyAction.setImage(dataUri)` on the selected keys and `DialAction.setFeedback({ img })` on the strip slices. Frames are pre-rendered 96×96 (keys) and 200×100 (strip) PNGs: a bouncing, hue-cycling ball plus a **Gray-coded 2×3 block pattern that encodes the frame index**, so a camera can read which frame each slot shows. Realistic payloads: ~26 KB per key frame, ~58 KB per strip frame (gradient + noise); a "flat" variant is ~0.5 KB.
- Camera: the iPhone Continuity Camera through OBS (1920×1080, 30 fps, recorded with OBS "Start Recording"). Orientation check passed in OBS (top-left key lit → top-left in the feed). **Photo Booth mirrors the image** (same key appeared top-right), so OBS was used throughout.
- Step 1 ratchet (`scripts/ratchet.sh`): scope × target fps × load = {1 key, top row (9), all keys (36), all keys + 6 strip slices (42)} × {10, 20, 30, 60 fps} × {idle, 18 × `yes` CPU burners}, 8 s each with 2 s blank gaps. Smoothness could not be judged by eye from a video, so the camera recording was decoded by `scripts/analyze.mjs` (ffmpeg → per-slot block sampling → frame ID per camera frame): delivered update rate, hold lengths, how many different frame IDs are visible across keys at once, send-vs-display timing, and how long slots keep changing after the plugin stops (`scripts/drain.sh`, run 3).
- Sender-side timing came from the plugin's own JSONL log (tick interval, `setImage` promise latency).

## What we learned
- **The pipe never drops; it queues.** With 36 keys at 60 fps the plugin sent 593 frames in 10 s and the keys kept stepping through them for **13.7 s after the plugin stopped**, at the same ~21 updates/s they showed during the burst (run 3, `drain-keys60-tex`). The "stop" (restore manifest icon) and every strip update waited behind that queue. High confidence: decoded frame IDs advance strictly in order through the whole drain.
- **Throughput for all 36 keys is about 20–23 key-updates/s per key (≈ 750–850 key images/s) idle, ~16/s under full CPU load.** 36 keys at 15 fps is sustained with no backlog (drain 0.07 s); 20 fps already queues (delivered 16.4/s, 2.2 s backlog after 15 s); 25/30/60 fps deliver 15–23/s and back up. High confidence (run 3 table, run 2 `keys-*` rows).
- **Cost is per image, not per byte.** 0.5 KB flat frames vs 26 KB textured frames: 23.9 vs 21.2 updates/s on 36 keys at 60 fps, drains of 11.5 s vs 13.7 s. `Target.Hardware` (skip the app's on-screen canvas) made no measurable difference (21.05 vs 21.09/s). Medium-high confidence.
- **One key or one row is fine at every rate we could see.** 1 key and 9 keys delivered 9.1 / 18.3 / 23 / 27 updates/s at 10 / 20 / 30 / 60 fps targets with no backlog; the 30 and 60 fps numbers are capped by the 30 fps camera, not by the deck. Holds were 1–3 camera frames with no outliers. CPU load did not change this. High confidence up to 20 fps; above that only "at least as good as a 30 fps camera can tell".
- **The strip (6 slices, 200×100 pixmap each) is just more images in the same FIFO.** 36 keys + 6 slices at 10 fps delivered 9.9/s on every key and 10.0/s on every slice with no backlog (run 3 `all10-tex-fresh`). In run 2 the strip received **0 updates/s for the whole no-load `all-*` series** because it sat behind a key backlog from the previous phase.
- **Keys are not updated as one frame.** Even when not backlogged, a single 30 fps camera frame shows 2–5 different frame IDs across the 36 keys (`distinct IDs across keys` column), i.e. the deck is painted key by key over tens of milliseconds, and the order is not row-major stable. For a "panel" animation spanning many keys, expect visible tearing between neighbours at high rates.
- **`setImage` / `setFeedback` promises say nothing about the display.** They resolved in 0.1–4 ms in every phase, including while 13 s of frames were queued. The SDK typings say exactly this: "`Promise` resolved when the request to set the image has been sent to Stream Deck" (`@elgato/streamdeck@3.0.4`, `dist/plugin/actions/key.d.ts`, `setImage`; same wording for `DialAction.setFeedback` in `dial.d.ts`). There is no paint/ack event in the SDK's event list (`dist/api/events/*`). The plugin's `setInterval` never slipped (tick max 18.9 ms at 60 fps, 102.9 ms at 10 fps) — the plugin cannot feel back-pressure.
- **Send-to-display latency, relative:** absolute latency was not measurable (the recording's clock is only known to the second). Relative to the 1-key-at-30-fps phase, 9 and 36 keys at 30/60 fps were within ±60 ms (one or two camera frames) when not backlogged; under load +27 to +61 ms; backlogged phases are seconds behind. Low-medium confidence on the small differences, high confidence on "backlog = seconds".
- Brief claims checked: "no native animation, plugin pushes each frame" — confirmed (only `setImage`/`setFeedback`/`setTitle`/`setState` exist). "Laggy above 10–15 fps" — refuted for 1 key / 1 row, roughly right for all 36 keys (15 fps sustained). "`setImage` is fire-and-forget" — confirmed. "Cost grows with the number of keys even if one panel is behind them" — confirmed, per image.

## Evidence
All under `experiments/01-animation-stress/evidence/` unless noted. The `.mov` recordings are git-ignored (250–320 MB each) and live in that folder on this Mac (also in `~/Movies/`).
- `01-orientation-obs.png` — orientation check (top-left key white, everything else black/idle).
- `run2-blocks-2026-10-30 10-04-06.mov`, `run2-phases.tsv`, `run2-sends.jsonl`, `run2-analysis.json`, `run2-summary.md` — the full ratchet (32 phases) with decodable frames.
- `run3-drain-2026-10-30 10-14-36.mov`, `run3-phases.tsv`, `run3-sends.jsonl`, `run3-analysis.json`, `run3-summary.md` — backlog/drain probe: 60 fps burst then stop, sustained 15/20/25 fps on 36 keys, flat vs textured payloads, hardware-only target, fresh 42-slot run at 10 fps.
- `run1-ball-2026-10-30 09-56-50.mov`, `run1-phases.tsv` — first ratchet with the plain bouncing-ball frames (same phase order as run 2); kept only as something a human can watch.
- `analyze-args.txt` — the grid/LCD geometry used; `scripts/analyze.mjs --dump <run>` prints the decoded ID timeline for key (0,0) and strip slice 0 of a phase.
- Plugin send logs with per-tick timing: `run2-sends.jsonl`, `run3-sends.jsonl` (`ev:"frame"` lines: `dtSinceLast`, `resolvedMs`).

Run 3 summary (36 keys unless noted; camera 30 fps):

| run | target fps | delivered updates/s (p50 key) | backlog drained after stop |
|---|---|---|---|
| keys 60 fps, 26 KB frames | 60 | 21.2 | 13.7 s |
| keys 60 fps, 0.5 KB frames | 60 | 23.9 | 11.5 s |
| keys 15 fps | 15 | 14.9 | 0.07 s |
| keys 20 fps | 20 | 16.4 | 2.2 s |
| keys 25 fps | 25 | 15.3 | 1.1 s |
| keys 30 fps, hardware-only target | 30 | 21.1 | 2.0 s |
| 36 keys + 6 strip slices, 10 fps | 10 | 9.9 (strip 10.0) | 0.15 s |

## Surprises
- Overload produces a **growing, silent backlog** rather than dropped or coalesced frames. A plugin that animates faster than ~15 fps on many keys will make the deck lag behind reality by seconds, and *every* later command (including "stop", icon restore, strip updates) waits in the same queue. Nothing in the SDK reports this.
- `DialAction.setFeedback({ img: "" })` does not clear the strip pixmap; the last image stays. `KeyAction.setImage(undefined)` does restore the manifest image.
- Photo Booth's preview is mirrored; only OBS shows true orientation.
- Payload size barely matters (0.5 KB vs 26 KB PNG ≈ 10 % throughput difference), and `Target.Hardware` does not help, so the bottleneck is per-image work between the app and the device, not the websocket or the app's canvas.
- The Elgato CLI `create` wizard is interactive-only (no output under `expect`); the scaffold was written by hand from the SDK README layout. `npx`/`npm` fail anywhere under this repo because the root `package.json` `devEngines` pins pnpm with a range; the CLI was installed globally from `/tmp`.

## Open questions
- **Absolute send-to-display latency** and anything above 30 fps need a 120 fps recording from a stable mount with a millisecond clock in frame (e.g. a phone stopwatch next to the deck) — the same `scripts/analyze.mjs` works on it given the grid geometry. Left for the tester.
- Is the ~800 key-images/s ceiling the USB link, the device, or the app's PNG→device-format conversion? Load sensitivity (−25 % with all cores busy) suggests the app does per-image CPU work; the flat-vs-textured result says the device link is not byte-bound. A JPEG payload test or Elgato's own guidance would settle it.
- Does the queue have a cap, or does it grow without bound (and does the app shed it on plugin restart)? The restart between runs appeared to clear it, which is the only recovery we found.
- For a simulator: the right model is "FIFO with ~1.2–1.5 ms per key image (≈ 1.6 ms under load), painted key by key, no drops" rather than a per-key frame rate.

## Addendum (Ticket 6): one animating key on Stream Deck Mobile

The first effect built on these numbers is the attention key's pulse: one key, 20 frames per second (the scheduler's fastest per-key pace, one frame every 50 ms), each frame a 144 px base64 SVG whose halo opacity changes. Observed on Stream Deck Mobile (the tester's phone, paired to the Stream Deck app, seen through iPhone Mirroring), not the + XL:
- The phone shows the pulse as a smooth breath with no visible stepping and no lag behind the app's own canvas: a tap through the mirror stilled the key within a frame or so, and the next tap restarted the pulse at once, so nothing was queued behind the frames. Consistent with the 1-key rows of the run 2 table (fine at every rate up to the camera's ceiling); the phone adds a wireless hop and still keeps up at 20 fps for one key.
- The app's own canvas and the phone agree frame for frame as far as a screenshot can tell; the phone rasterises the SVG halo (a radial gradient) cleanly, so SVG gradients are safe on Mobile as well as on the app.
- The scheduler's budget model (`@liquideck/core`: `KEY_IMAGE_MS` 1.35, `MAX_BACKLOG_MS` 50) is taken from the + XL measurements above; whether Mobile's pipe is faster or slower per image is unmeasured. One key at 20 fps is far inside either, so this check says nothing about the ceiling on Mobile. Measuring it needs the all-keys ratchet on a subscription (the free tier unlocks six keys).
- Install loop this time: by the time the agent took its screenshot, `open` on the rebuilt `.streamDeckPlugin` had already been answered (the app showed a "LiquiDeck plugin installed" banner) and `open` on the Mobile profile had imported it as "sample-deck (Stream Deck Mobile) copy 1" and switched the phone to it. The tester was at the keyboard and reports clicking the prompts before the agent looked, so this is not evidence that the app skips them; the steps in `docs/process.md` stand.
