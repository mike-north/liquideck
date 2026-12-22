/**
 * The deck's look by time of day, as a table by look and role. Day: every
 * control as drawn. Night (22:00 to 08:00, or Night mode on): the OmniFocus
 * keys at half, the focus timer and the Night key as drawn, every other key
 * blank, and the strip in dim red. The look is worked out once a frame.
 */
import { defineStyle, dim, recolor, type Node } from "@liquideck/core";
import { roles } from "./roles.js";
import { night } from "./state/night.js";

type Look = "day" | "night";
type RoleName = keyof typeof roles;
type Restyle = (tree: Node) => Node | null;

const keep: Restyle = (tree) => tree;

/** Each look: what each named role becomes, what every other control becomes, and what the strip becomes. */
const LOOKS: Readonly<Record<Look, { readonly roles: Partial<Record<RoleName, Restyle>>; readonly other: Restyle; readonly strip: Restyle }>> = {
  day: { roles: {}, other: keep, strip: keep },
  night: {
    roles: { omnifocus: (tree) => dim(tree, 0.5), focus: keep, night: keep },
    other: () => null,
    strip: (tree) => recolor(tree, "#a00000"),
  },
};

const lookAt = (now: Date, nightMode: boolean): Look => (nightMode || now.getHours() >= 22 || now.getHours() < 8 ? "night" : "day");

export const style = defineStyle(roles, {
  look: (view) => LOOKS[lookAt(view.now, view.state(night).on)],
  key: (tree, role, look) => ((role === undefined ? undefined : look.roles[role]) ?? look.other)(tree),
  strip: (tree, _role, look) => look.strip(tree),
});
