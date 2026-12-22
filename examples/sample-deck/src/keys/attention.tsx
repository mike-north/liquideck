/**
 * The attention key: a red bell that breathes until a tap acknowledges it.
 * The next tap makes it ask for attention again.
 *
 * Whether it is acknowledged is UI state the key owns: `attention()` makes
 * it, so each call is a key with a bell of its own. The breathing is
 * declared in the picture and timed by the deck's clock.
 */
import { Breathe, Icon, key, state } from "@liquideck/core";
import type { Key } from "@liquideck/core";

/** One breath of the bell, in ms. */
const BREATH_MS = 1_000;

/** A key that asks for attention until tapped, with its own bell. */
export function attention(): Key {
  const acknowledged = state({ initial: false, on: { toggle: (seen: boolean) => !seen } });
  return key({
    read: (view) => view.state(acknowledged),
    show: (seen) =>
      seen ? (
        <Icon name="bell" color="#8e8e93" glow={0} />
      ) : (
        <Breathe period={BREATH_MS}>
          <Icon name="bell" color="#ff3b30" glow={1} />
        </Breathe>
      ),
    tap: acknowledged.toggle(),
  });
}
