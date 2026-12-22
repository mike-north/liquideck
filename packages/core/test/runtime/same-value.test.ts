/**
 * Read comparison treats class values by identity, independently of the
 * plain records admitted as kept data. UI state and control reads may
 * still carry class instances with distinct meaning but equal fields.
 */
import { describe, expect, it } from "vitest";

import { sameValue } from "../../src/runtime.js";

/** Equal enumerable fields do not make two domain instances interchangeable. */
class Entry {
  readonly count = 1;
}

describe("class identity in read comparison", () => {
  it("matches an instance only with itself", () => {
    const value = new Entry();
    expect(sameValue(value, value)).toBe(true);
    expect(sameValue(value, new Entry())).toBe(false);
  });

  it("does not equate an instance with an ordinary record with equal fields", () => {
    expect(sameValue(new Entry(), { count: 1 })).toBe(false);
    expect(sameValue({ count: 1 }, new Entry())).toBe(false);
  });
});
