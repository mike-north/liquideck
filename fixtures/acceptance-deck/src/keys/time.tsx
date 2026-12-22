/**
 * The keys about time: the clock and Night mode.
 */
import { Icon, Words, key } from "@liquideck/core";
import { PALETTE, clockText, dateText } from "./look.js";
import { openApp } from "../sources/mac.js";
import { roles } from "../roles.js";
import { night } from "../state/night.js";

export const clockKey = key({
  read: (view) => view.now,
  role: roles.clock,
  show: (now) => <Words text={clockText(now)} label={dateText(now)} size="large" />,
  tap: openApp("com.apple.clock"),
});

export const nightKey = key({
  read: (view) => view.state(night).on,
  role: roles.night,
  show: (on) => <Icon name="moon" color={PALETTE.indigo} glow={on ? 1 : 0} label="night" />,
  tap: night.toggle(),
});
