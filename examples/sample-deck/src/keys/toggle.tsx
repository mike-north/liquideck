/**
 * The toggle: a key that is either on or off, and each tap flips it.
 *
 * Whether it is on is UI state the key owns: `toggle()` makes it with
 * `state(...)`, so each call is a key with a switch of its own, starting
 * off. The key draws it as words fitted to the key, so it reads `off`, then
 * `on` after the first tap, then `off` again after the second.
 */
import { Words, key, state } from "@liquideck/core";
import type { Key } from "@liquideck/core";

/**
 * A key that flips between on and off on each tap, with its own switch.
 */
export function toggle(): Key {
  const on = state({ initial: false, on: { flip: (isOn: boolean) => !isOn } });
  return key({
    read: (view) => view.state(on),
    show: (isOn) => <Words text={isOn ? "on" : "off"} />,
    tap: on.flip(),
  });
}
