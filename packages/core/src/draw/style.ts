/**
 * The deck's style: how every control is restyled, by its role, after it
 * has drawn.
 *
 * The style applies to the finished tree, never to a control's props: it
 * cannot reach into a key's props without coupling to every key's prop
 * names, while a tree transform (./restyle.ts) needs only the paint
 * conventions the parts follow. Its `look` is computed once a frame from
 * the view, so a look that depends on the time or on UI state is worked out
 * once for the whole deck, not once per key.
 *
 * `defineStyle` is typed by the deck's roles and its look. What it returns
 * is an opaque handle, like a key or a deck; the same functions, untyped,
 * are kept behind it for the runtime ({@link styleFunctions}): the runtime
 * computes `look(view)` once a frame and passes each finished key tree to
 * `key`, and each dial slice's tree and the strip layer's tree to `strip`.
 */
import type { Roles } from "../roles.js";
import type { View } from "../types.js";
import type { Node } from "./tree.js";

/**
 * A deck's style, made by {@link defineStyle} and given to `defineDeck`.
 * Opaque: the deck reads it, nothing else does.
 *
 * @public
 */
export interface Style {
  /** Tells a style from other values. */
  readonly kind: "style";
}

/**
 * A style as its author writes it, for {@link defineStyle}.
 *
 * @typeParam RoleName - The deck's role names, from `defineRoles`.
 * @typeParam Look - What `look` computes for a frame.
 *
 * @public
 */
export interface StyleSpec<RoleName extends string, Look> {
  /**
   * The look for a frame: computed once a frame from the view, and again
   * only when what it read changed.
   *
   * @param view - The deck's view: its data, UI state, clock and page.
   * @returns The look, handed to `key` and `strip`.
   */
  look(view: View): Look;
  /**
   * The tree to draw for a key.
   *
   * @param tree - The key's finished tree.
   * @param role - The key's role, or `undefined` for a key with none or with a role not among the deck's roles.
   * @param look - The frame's look.
   * @returns The tree to draw; `null` is blank.
   */
  key(tree: Node, role: RoleName | undefined, look: Look): Node | null;
  /**
   * The tree to draw for a dial's slice or the strip layer. Left out, each
   * is drawn as its control drew it.
   *
   * @param tree - The finished tree.
   * @param role - The dial's role, or `undefined`; the strip layer has none.
   * @param look - The frame's look.
   * @returns The tree to draw; `null` is blank.
   */
  strip?(tree: Node, role: RoleName | undefined, look: Look): Node | null;
}

/** A style's functions as the runtime calls them: the spec's, with the look and the role's type erased. */
export interface StyleFunctions {
  /** The look for this frame, computed once a frame from the tracked view. */
  look(view: View): unknown;
  /** The tree to draw for a key, from its finished tree, its role's name and the frame's look; `null` is blank. */
  key(tree: Node, role: string | undefined, look: unknown): Node | null;
  /** The tree to draw for a dial's slice or the strip layer; the tree as it is when the style gives no `strip`. */
  strip(tree: Node, role: string | undefined, look: unknown): Node | null;
}

/** The functions behind every style `defineStyle` made, keyed by the style itself. */
const styles = new WeakMap<object, StyleFunctions>();

/**
 * The functions behind a style.
 *
 * @param style - A style made by {@link defineStyle}.
 * @returns Its look, key and strip functions.
 * @throws TypeError when the style was not made by `defineStyle`.
 */
export function styleFunctions(style: Style): StyleFunctions {
  const found = styles.get(style);
  if (found === undefined) throw new TypeError("A deck was given a style that defineStyle did not make.");
  return found;
}

/**
 * How the deck restyles every control. `look` is computed once a frame from
 * the view; `key` and `strip` take each finished tree with its role's name
 * and that look, and return the tree to draw (`null` is blank). The style
 * sees only the finished tree, never a control's props. Without `strip`,
 * the strip is drawn as its controls drew it. A role that is not one of
 * `roles` reaches `key` and `strip` as `undefined`.
 *
 * @example
 * ```ts
 * export const style = defineStyle(roles, {
 *   look: (view) => (view.now.getHours() >= 22 ? "night" : "day"),
 *   key: (tree, role, look) => (look === "night" && role !== "clock" ? null : tree),
 * });
 * ```
 *
 * @param roles - The deck's roles, from `defineRoles`, which type the role names.
 * @param spec - The look, and how a key's and the strip's trees are restyled.
 * @returns The style, for `defineDeck`.
 *
 * @public
 */
export function defineStyle<RoleName extends string, Look>(roles: Roles<RoleName>, spec: StyleSpec<RoleName, Look>): Style {
  const known = new Set<string>(Object.keys(roles));
  const roleName = (role: string | undefined): RoleName | undefined => (role !== undefined && known.has(role) ? (role as RoleName) : undefined);
  const style: Style = Object.freeze({ kind: "style" });
  styles.set(
    style,
    Object.freeze({
      look: (view: View): unknown => spec.look(view),
      key: (tree: Node, role: string | undefined, look: unknown) => spec.key(tree, roleName(role), look as Look),
      strip: (tree: Node, role: string | undefined, look: unknown) => (spec.strip === undefined ? tree : spec.strip(tree, roleName(role), look as Look)),
    }),
  );
  return style;
}
