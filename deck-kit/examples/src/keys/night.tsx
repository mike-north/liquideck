/**
 * The Night key: a moon, lit while Night mode is on. A tap turns it on
 * until 08:00, or off.
 */
import { Icon, key } from "@liquideck/core";
import { roles } from "../roles.js";
import { night } from "../state/night.js";

export const nightKey = key({
  read: (view) => view.state(night).on,
  role: roles.night,
  show: (on) => <Icon name="moon" color="#5e5ce6" glow={on ? 1 : 0} label="night" />,
  tap: night.toggle(),
});
