/**
 * The words a tree shows, as a reader would list them: what a test reads as
 * a control's `texts`, and what `projectTree` reports as the words shown.
 *
 * One string per `text` element, in document order. Within an element, its
 * own strings and its `tspan`s' strings are joined by one space: the lines
 * a part wraps text onto are layout, not content, so a `Words` part
 * reads as one string however its text wrapped.
 */
import type { Child, Node } from "./tree.js";

/**
 * Every string inside one `text` element, in order, through nested `tspan`s.
 *
 * @param children - The element's children.
 * @param out - Where the strings go.
 */
function collectStrings(children: readonly Child[] | undefined, out: string[]): void {
  for (const child of children ?? []) {
    if (typeof child === "string") out.push(child);
    else collectStrings(child.children, out);
  }
}

/**
 * The words a tree shows: one string per `text` element, in document order.
 *
 * @param tree - A finished tree, or `null` for a blank control.
 * @returns The strings; empty for `null` or a tree without text.
 */
export function textsOf(tree: Node | null): readonly string[] {
  const out: string[] = [];
  const walk = (node: Node): void => {
    if (node.type === "text") {
      const strings: string[] = [];
      collectStrings(node.children, strings);
      const joined = strings
        .map((each) => each.trim())
        .filter((each) => each !== "")
        .join(" ");
      if (joined !== "") out.push(joined);
      return;
    }
    for (const child of node.children ?? []) {
      if (typeof child !== "string") walk(child);
    }
  };
  if (tree !== null) walk(tree);
  return out;
}
