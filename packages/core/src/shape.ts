/**
 * A source's data contract: fields, nested records, lists, dates and closed
 * string choices. The same shape determines the fetch's TypeScript result
 * and the schema used to validate every report, including test deliveries.
 * This module owns the authoring vocabulary; schema.ts compiles and checks it.
 */
/**
 * The scalar values a source may report; dates have their own kind.
 *
 * @public
 */
export type ScalarKind = "integer" | "number" | "string" | "boolean";

/**
 * A string that is one of these values. Published as a JSON Schema `enum`.
 *
 * @typeParam Value - The values the string may take.
 *
 * @public
 */
export interface OneOf<Value extends string> {
  /** The values, in the order they were given. */
  readonly oneOf: readonly Value[];
}

/**
 * A field that holds one of a closed set of strings.
 *
 * @param values - The values the field may take, at least one.
 * @returns The kind, for a shape: `{ state: oneOf("allow", "asks") }`.
 *
 * @public
 */
export function oneOf<const Values extends readonly [string, ...string[]]>(...values: Values): OneOf<Values[number]> {
  return { oneOf: values };
}

/**
 * A list of records, written as one record in brackets; each item conforms to the same shape.
 *
 * @public
 */
export type ListShape = readonly [DataShape];

/**
 * A field name to its kind; a name ending in `?` may be missing or undefined in reported data.
 *
 * @public
 */
export interface DataShape {
  /** The field's kind. */
  readonly [field: string]: FieldKind;
}

/**
 * What one field of a {@link DataShape} holds.
 *
 * @public
 */
export type FieldKind = ScalarKind | "date" | OneOf<string> | DataShape | ListShape;

/**
 * The TypeScript type of the value a field of kind `Kind` holds.
 *
 * @typeParam Kind - The field's kind.
 *
 * @public
 */
export type FieldValue<Kind extends FieldKind> =
  Kind extends OneOf<infer Value>
    ? Value
    : Kind extends "integer" | "number"
      ? number
      : Kind extends "string"
        ? string
        : Kind extends "boolean"
          ? boolean
          : Kind extends "date"
            ? Date
            : Kind extends readonly [infer Item extends DataShape]
              ? readonly DataOf<Item>[]
              : Kind extends DataShape
                ? DataOf<Kind>
                : never;

/**
 * The data a shape describes: one readonly property per field, with closed
 * choices narrowed to their values. A key ending in `?` becomes an optional
 * property named without the `?`; it may be absent or undefined, whether or
 * not `exactOptionalPropertyTypes` is enabled. Every other field is required.
 *
 * In a helper that is generic over the shape, an optional field reads as the
 * union of the shape's field types. To keep the precise type, make the helper
 * generic over the data instead, as in
 * `<D extends { readonly due?: Date | undefined }>`.
 *
 * @typeParam Shape - The source's {@link DataShape}, as given to
 * {@link defineSource}, {@link defineFeed}, or {@link defineKeptSource}. Each
 * key names a property; a trailing `?` is dropped from the name.
 *
 * @example
 * ```ts
 * type Focus = DataOf<{ name: "string"; "at?": "date" }>;
 * // { readonly name: string; readonly at?: Date | undefined }
 * ```
 *
 * @public
 */
export type DataOf<Shape extends DataShape> = {
  [Key in keyof ({
    readonly [Field in keyof Shape as Field extends `${string}?` ? never : Field]: FieldValue<Shape[Field]>;
  } & {
    readonly [Field in keyof Shape as Field extends `${infer Name}?` ? Name : never]?: FieldValue<Shape[Field]> | undefined;
  })]: ({
    readonly [Field in keyof Shape as Field extends `${string}?` ? never : Field]: FieldValue<Shape[Field]>;
  } & {
    readonly [Field in keyof Shape as Field extends `${infer Name}?` ? Name : never]?: FieldValue<Shape[Field]> | undefined;
  })[Key];
};
