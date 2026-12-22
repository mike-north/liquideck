/**
 * The deck's look by time of day, as a table. Work: every key as drawn.
 * Evening: launchers and shortcuts dim grey, white text warm. Night (22:00
 * to 08:00, or Night mode): every key black but the clock in dim red, a
 * Claude session that needs Mike, the lights and scenes at half, and Night
 * mode; the strip in dim red. The look is worked out once a frame.
 */
import { defineStyle, dim, recolor, recolorWhite, type Node } from "@liquideck/core";
import { PALETTE } from "./keys/look.js";
import { roles } from "./roles.js";
import { night } from "./state/night.js";

/** The three looks of the day. */
type DayLook = "work" | "evening" | "night";

/** The ask's table: Night 22:00 to 08:00 or in Night mode; Work weekdays 08:00 to 18:00; Evening otherwise. */
function dayLook(now: Date, nightMode: boolean): DayLook {
  const hour = now.getHours();
  const weekend = now.getDay() === 0 || now.getDay() === 6;
  if (nightMode || hour >= 22 || hour < 8) return "night";
  return !weekend && hour < 18 ? "work" : "evening";
}

type Restyle = (tree: Node) => Node | null;
type RoleName = keyof typeof roles;

const keep: Restyle = (tree) => tree;
const hide: Restyle = () => null;
const half: Restyle = (tree) => dim(tree, 0.5);

/** Each look: what each named role becomes, what every other role becomes, and what the strip becomes. */
const LOOKS: Readonly<Record<DayLook, { readonly roles: Partial<Record<RoleName, Restyle>>; readonly other: Restyle; readonly strip: Restyle }>> = {
  work: { roles: {}, other: keep, strip: keep },
  evening: {
    roles: { launcher: (tree) => recolor(tree, PALETTE.evenGrey), shortcut: (tree) => recolor(tree, PALETTE.evenGrey) },
    other: (tree) => recolorWhite(tree, PALETTE.warmWhite),
    strip: keep,
  },
  night: {
    roles: { clock: (tree) => recolor(tree, PALETTE.nightRed), light: half, scene: half, claudeNeedsMe: keep, night: keep },
    other: hide,
    strip: (tree) => recolor(tree, PALETTE.nightRed),
  },
};

export const style = defineStyle(roles, {
  look: (view) => LOOKS[dayLook(view.now, view.state(night).on)],
  key: (tree, role, look) => ((role === undefined ? undefined : look.roles[role]) ?? look.other)(tree),
  strip: (tree, _role, look) => look.strip(tree),
});
