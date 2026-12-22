/**
 * Roles: what the deck's style calls a kind of control. They are typed
 * values made once, so a misspelt role does not compile and the style is
 * given role names typed from the same list.
 *
 * A leaf: the drawing half's `defineStyle` imports `Roles` from here.
 */

declare const roleBrand: unique symbol;

/**
 * What the deck's style calls a kind of control. Made by
 * {@link defineRoles}, so a misspelt role does not compile.
 *
 * @typeParam Name - The role's name.
 *
 * @public
 */
export interface Role<Name extends string = string> {
  /** The name the style is given for a control of this role. */
  readonly name: Name;
  /** Brands a role as made by `defineRoles`; never set. */
  readonly [roleBrand]: true;
}

/**
 * The deck's roles, by name.
 *
 * @typeParam Name - The names given to `defineRoles`.
 *
 * @public
 */
export type Roles<Name extends string> = { readonly [N in Name]: Role<N> };

/**
 * Name the deck's roles.
 *
 * @param names - Each role's name, once each.
 * @returns Each role by its name: `roles.launcher`.
 * @throws RangeError when a name is empty or given twice.
 *
 * @public
 */
export function defineRoles<const Names extends readonly string[]>(...names: Names): Roles<Names[number]> {
  const roles = new Map<string, { readonly name: string }>();
  for (const name of names) {
    if (name === "") throw new RangeError("A role needs a name.");
    if (roles.has(name)) throw new RangeError(`The role ${JSON.stringify(name)} is named twice.`);
    roles.set(name, Object.freeze({ name }));
  }
  return Object.freeze(Object.fromEntries(roles)) as unknown as Roles<Names[number]>;
}
