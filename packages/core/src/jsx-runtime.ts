/**
 * The JSX factory, `@liquideck/core/jsx-runtime`, for
 * `"jsx": "react-jsx"` with `"jsxImportSource": "@liquideck/core"`.
 *
 * There is no React and no runtime dependency. The factory builds the same
 * plain drawing nodes declared in ./draw/tree.ts. Decks are authored in
 * JSX; nodes are the representation the runtime styles and serializes:
 *
 * - With a tag of the SVG subset, `jsx(tag, props)` makes
 *   `{ type: tag, ...props, children }`. Children are flattened, and the
 *   nothing a condition yields (`false`, `null`, `undefined`) is dropped. A
 *   node written with no children has no `children` key.
 * - With a function, it calls the function with the props, so
 *   `<Ring color="#fff" ... />` is exactly `Ring({ color: "#fff", ... })`.
 * - A fragment is a `g`.
 *
 * There are no hooks: a component is a pure function of its props. What it
 * needs from the deck (data, UI state, the clock) arrives as props, read by
 * the control's `read`. The JSX `key` argument has no meaning here: a tree
 * is compared by value, not reconciled.
 *
 * The entry also exports the drawing types its declarations name (`Node`,
 * `Intrinsics`, `Children` and the types they are made of), the same types
 * `@liquideck/core` exports, so its declarations stand on their own.
 *
 * @packageDocumentation
 */
import { flattenChildren, type Children, type Intrinsics, type Node } from "./draw/tree.js";

export type { AnimateNode, Child, Children, Color, Easing, ElementNode, Intrinsics, Node, Paint, Presentation } from "./draw/tree.js";

/**
 * A component: props in, a node out (or `null` for nothing).
 *
 * @public
 */
export type Component<Props> = (props: Props) => Node | null;

/**
 * Build one node from a tag and its props, as the compiled JSX calls it.
 *
 * @param type - An SVG tag of the subset, or a component.
 * @param props - The element's attributes, with `children` as written.
 * Untyped here: the compiler checks props against `JSX.IntrinsicElements`
 * or the component's own props before it calls this.
 * @returns The node, or what the component returned, which is `null` for a
 * component that draws nothing.
 *
 * @public
 */
export function jsx(type: keyof Intrinsics | Component<never>, props: object): Node | null {
  if (typeof type === "function") return (type as (props: object) => Node | null)(props);
  const { children, ...attributes } = props as { readonly children?: Children };
  return (children === undefined ? { type, ...attributes } : { type, ...attributes, children: flattenChildren(children) }) as Node;
}

/**
 * {@link jsx} for an element with several static children; the same node.
 *
 * @param type - An SVG tag of the subset, or a component.
 * @param props - The element's attributes, with `children` as written;
 * untyped for the reason `jsx` gives.
 * @returns The node, or what the component returned, which is `null` for a
 * component that draws nothing.
 *
 * @public
 */
export function jsxs(type: keyof Intrinsics | Component<never>, props: object): Node | null {
  return jsx(type, props);
}

/**
 * A fragment, `<>...</>`: its children in a `g`.
 *
 * @param props - The fragment's children.
 * @returns A `g` holding them.
 *
 * @public
 */
export function Fragment(props: { readonly children?: Children }): Node {
  return { type: "g", children: flattenChildren(props.children) };
}

/**
 * What the JSX compiler checks an element against.
 *
 * @public
 */
// eslint-disable-next-line @typescript-eslint/no-namespace -- TypeScript looks JSX types up only in a namespace named JSX.
export declare namespace JSX {
  /** What an element expression is: a node. */
  type Element = Node;
  /** Tell the JSX compiler which property carries an element's children. */
  interface ElementChildrenAttribute {
    /** Children are checked against the element or component's props. */
    children: object;
  }
  /** The curated SVG tags and their accepted drawing attributes. */
  type IntrinsicElements = { readonly [Tag in keyof Intrinsics]: Intrinsics[Tag] & { readonly children?: Children } };
}
