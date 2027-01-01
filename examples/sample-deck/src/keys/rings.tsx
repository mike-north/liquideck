/**
 * The three OmniFocus rings, in the style of OmniFocus's Apple Watch
 * complications: a ring in red, orange or yellow with the count inside and
 * a label beneath. The rings differ only in data, so the look by state is a
 * table and the key is written once.
 *
 * Before the first count a ring shows `…`, dim. A count of zero sits dim
 * and still; a count lights the ring up; past due with a count breathes.
 * When OmniFocus stops answering, the last count stays inside the ring and
 * the label reads `past due` above `stale`. A hold opens OmniFocus on the ring's
 * state; a tap does nothing.
 */
import { Ring, key } from "@liquideck/core";
import type { Key } from "@liquideck/core";

import { omnifocus, openOmniFocus } from "../sources/omnifocus.js";
import type { Due } from "../sources/omnifocus.js";

const RINGS = {
  pastDue: { color: "#ff3b30", label: "past due", breathe: 1_200 },
  dueToday: { color: "#ff9500", label: "due today", breathe: undefined },
  dueSoon: { color: "#ffcc00", label: "due soon", breathe: undefined },
} as const;

/** The ring counting one state. */
export function ring(due: Due): Key {
  const { color, label, breathe } = RINGS[due];
  return key({
    read: (view) => view.data(omnifocus),
    show: ({ value, stale }) => {
      const count = value?.[due];
      return (
        <Ring
          color={color}
          text={count === undefined ? "…" : String(count)}
          label={stale ? `${label}\nstale` : label}
          glow={count ? 1 : 0}
          breathe={count ? breathe : undefined}
        />
      );
    },
    hold: openOmniFocus(due),
  });
}
