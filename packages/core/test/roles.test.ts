/**
 * `defineRoles` names a deck's roles; a role's name is the author's, so it
 * may be any non-empty string, including names every object inherits.
 */
import { describe, expect, it } from "vitest";

import { defineRoles } from "../src/roles.js";

describe("defineRoles (#159: names an object inherits are still names)", () => {
  it("accepts roles named toString and constructor", () => {
    const roles = defineRoles("toString", "constructor");
    expect(Object.keys(roles)).toEqual(["toString", "constructor"]);
    expect(roles.toString).toMatchObject({ name: "toString" });
    expect(roles.constructor).toMatchObject({ name: "constructor" });
  });

  it("still refuses a name given twice, and an empty name", () => {
    expect(() => defineRoles("a", "a")).toThrow(RangeError);
    expect(() => defineRoles("")).toThrow(RangeError);
  });
});
