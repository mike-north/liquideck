/**
 * The Mac's microphone, as data: live while its input volume is above zero.
 * Going live sets the input volume to a working level, and muting sets it to
 * zero. Each action says what it expects the mic to become, so a key shows
 * the change at once. The running example issues volume writes in order.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { action, defineActions, defineSource } from "@liquideck/core";

const run = promisify(execFile);

/** AppleScript, by its absolute path: the plugin runs with a bare PATH. */
const OSASCRIPT = "/usr/bin/osascript";

/** The input volume a live mic is set to, from 0 to 100. */
const LIVE_LEVEL = 75;

/** How long one volume write may take, in milliseconds, before it is killed so that later writes can run. */
const WRITE_TIMEOUT_MS = 5_000;

/**
 * Runs writes one at a time, in the order given, so that a later mute cannot
 * be overtaken by a slow unmute. Each caller receives its own write's failure,
 * and a failed write does not stop the ones behind it.
 */
export function oneAtATime(): (write: () => Promise<void>) => Promise<void> {
  let last = Promise.resolve();
  return (write) => {
    const done = last.then(write);
    last = done.catch(() => undefined);
    return done;
  };
}

const inOrder = oneAtATime();

function setInputVolume(level: number): Promise<void> {
  return inOrder(async () => { await run(OSASCRIPT, ["-e", `set volume input volume ${String(level)}`], { timeout: WRITE_TIMEOUT_MS, killSignal: "SIGKILL" }); });
}

export const mic = defineSource({
  name: "mic",
  shape: { live: "boolean" },
  fetch: async () => {
    const { stdout } = await run(OSASCRIPT, ["-e", "input volume of (get volume settings)"]);
    return { live: Number(stdout.trim()) > 0 };
  },
});

export const { goLive, mute } = defineActions({
  goLive: action(() => setInputVolume(LIVE_LEVEL), { expect: () => mic.patch(() => ({ live: true })) }),
  mute: action(() => setInputVolume(0), { expect: () => mic.patch(() => ({ live: false })) }),
});
