/**
 * The mic key, push to talk. It goes live as it goes down, so the user is
 * heard from the moment they press. On release it decides from what it showed
 * at the down: a tap on a mic that was live mutes it, a tap on a muted mic
 * leaves it live, and a hold, talking only while held, mutes it. When the
 * pressed key leaves view, it mutes without waiting for a physical release.
 */
import { Icon, Words, key } from "@liquideck/core";
import { goLive, mic, mute } from "../sources/mic.js";

export const micKey = key({
  read: (view) => view.data(mic),
  show: ({ value, stale }) =>
    stale && value !== undefined ? (
      <Words text={value.live ? "live stale" : "muted stale"} scroll />
    ) : value?.live === true ? (
      <Icon name="mic" color="#ff3b30" glow={1} label="live" />
    ) : (
      <Icon name="mic-slash" color="#ffffff" glow={0} label={value === undefined ? (stale ? "unavailable" : "…") : "muted"} />
    ),
  down: ({ value }) => (value?.live === true ? [] : goLive()),
  tap: ({ value }) => (value?.live === true ? mute() : []),
  hold: mute(),
  end: (reason) => (reason === "cancelled" ? mute() : []),
});
