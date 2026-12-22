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

/** The tail of the in-process write queue, including a possibly slow unmute. */
let writes = Promise.resolve();

/** Keep a later mute behind earlier writes. Each action still receives its own failure. */
function setInputVolume(level: number): Promise<void> {
  const write = writes.then(async () => { await run(OSASCRIPT, ["-e", `set volume input volume ${String(level)}`], { timeout: WRITE_TIMEOUT_MS, killSignal: "SIGKILL" }); });
  writes = write.catch(() => undefined);
  return write;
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
