# 01 — Animation stress test

## Question
How smooth can multi-frame animation be on the XL, and does it break down when many keys animate at once or the Mac is under load?

The answer decides how the simulator should render animation. If the hardware gets janky, the simulator has to show that jank instead of looking optimistically smooth.

## Hypothesis
Animating every key plus the touch strip at a target frame rate, under CPU load, looks smooth to the eye.

## Unverified going in
- There's no native animation. The plugin pushes each frame as an image.
- Things get laggy above about 10–15 fps.
- `setImage` is fire-and-forget. Its promise resolves when the message reaches the Stream Deck app, not when pixels change. There's no paint callback.
- Each key gets its own image over the pipe, so cost may grow with the number of animating keys even if there's one panel behind them.

## Step 1 — cheap test (do this first)
- Animate every key and every touch strip slice with a short multi-frame loop, something more interesting than a flash, like a bounce or pulse.
- Try a few target frame rates.
- Repeat under heavy CPU load.
- Vary how many keys animate at once (1, a row, all).
- Watch through the camera and judge: smooth, or janky?

**If it's smooth across the board, stop.** Write the findings note. The simulator can assume smooth.

## Step 2 — only if step 1 shows jank
- Give each test frame a machine-readable frame ID. A simple block pattern is easier to decode reliably than digits.
- Log when the plugin sent each frame.
- Ask the tester to record a 120 fps video from a stable mount.
- Analyse the video with a deterministic script (for example OpenCV: crop each key, decode the pattern, build a per-key timeline). Don't inspect frames by eye.
- Report delivered fps, dropped frames, hold times, and send-to-display latency, broken down by number of animating keys and by CPU load.

Keep Step 2 only as deep as it takes to explain the jank.

## Done when
We can say roughly what frame rate and how many animating keys stay smooth, and what load does to that.
