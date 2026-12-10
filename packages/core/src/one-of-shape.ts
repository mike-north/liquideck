/** Resolve the `oneOf` shorthand wherever a source field's shape is interpreted. */
import type { OneOf } from "./shape.js";

/**
 * A plain object from any JavaScript realm, or a null-prototype dictionary.
 * Every realm's Object.prototype ends the chain and has its own isPrototypeOf, so
 * no realm identity is needed.
 */
function isListItemShape(value: unknown): boolean {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value) as object | null;
  // A class that extends null also ends the chain, without Object.prototype's methods.
  return prototype === null || (Object.getPrototypeOf(prototype) === null && Object.hasOwn(prototype, "isPrototypeOf"));
}

/**
 * An array-valued `oneOf` declares string choices. A tuple holding one plain
 * object instead declares a list field named `oneOf` inside the enclosing shape.
 * @internal
 */
export function isOneOf(kind: unknown): kind is OneOf<string> {
  if (typeof kind !== "object" || kind === null || !("oneOf" in kind)) {
    return false;
  }
  const choices = kind.oneOf;
  return Array.isArray(choices) && !(choices.length === 1 && isListItemShape(choices[0]));
}
