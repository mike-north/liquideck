/**
 * Parts size themselves from the device a deck draws for, not from one
 * model. There is one device in the facts table today, so a made-up keys-only
 * 72-pixel device stands in for a second one.
 */
import { describe, expect, it } from "vitest";

import { STREAM_DECK_PLUS_XL, deviceFacts, type DeviceFacts } from "../../src/device.js";
import { keySize, geometryOf, sliceSize, stripSize, withGeometry } from "../../src/draw/parts.js";
import { keySvg } from "../../src/draw/svg.js";

const small: DeviceFacts = {
  ...deviceFacts(STREAM_DECK_PLUS_XL),
  name: "made-up 15-key",
  keys: { columns: 5, rows: 3 },
  keyImageSize: 72,
};

describe("drawing sizes", () => {
  it("are the + XL's outside a deck's drawing", () => {
    expect(keySize()).toBe(144);
    expect(sliceSize()).toEqual({ width: 200, height: 100 });
    expect(stripSize()).toEqual({ width: 1200, height: 100 });
  });

  it("are the device's while drawing for it, and go back after, even on a throw", () => {
    withGeometry(geometryOf(small), () => {
      expect(keySize()).toBe(72);
      expect(keySvg(null)).toContain('width="72"');
      withGeometry(geometryOf(deviceFacts(STREAM_DECK_PLUS_XL)), () => {
        expect(keySize()).toBe(144);
      });
      expect(keySize()).toBe(72);
    });
    expect(() => withGeometry(geometryOf(small), () => {
      throw new Error("draw failed");
    })).toThrow("draw failed");
    expect(keySize()).toBe(144);
  });
});
