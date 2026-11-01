/**
 * SPIKE: the mode-switching dial under both shapes, driven as a bare flow.
 * Turning adjusts the volume, a press switches to the brightness, a second
 * press back; each change reaches the bound sink.
 */
import { createFlow } from "@liquideck/core";
import { describe, expect, it } from "vitest";

import { avDial } from "../src/flows/av-dial.js";
import { avDial2 } from "../src/flows/av-dial-2.js";

describe("the AV dial", () => {
  it("first shape: adjusts volume, then brightness after a press, then volume again", () => {
    const asked: string[] = [];
    const flow = createFlow(avDial, { volume: (v: unknown) => asked.push(`volume ${String(v)}`), brightness: (v: unknown) => asked.push(`brightness ${String(v)}`) });
    flow.deliver({ type: "rotate", ticks: 3 });
    expect(flow.surface().strip).toEqual({ type: "text", text: "volume\n53" });
    flow.deliver({ type: "press" });
    flow.deliver({ type: "rotate", ticks: -2 });
    expect(flow.surface().strip).toEqual({ type: "text", text: "brightness\n78" });
    flow.deliver({ type: "press" });
    flow.deliver({ type: "rotate", ticks: 1 });
    expect(flow.surface().strip).toEqual({ type: "text", text: "volume\n54" });
    expect(asked).toEqual(["volume 53", "brightness 78", "volume 54"]);
  });

  it("second shape: the same, with the levels as runtime-held children", () => {
    const asked: string[] = [];
    const flow = createFlow(avDial2, {
      volume: { set: (v: unknown) => asked.push(`volume ${String(v)}`) },
      brightness: { set: (v: unknown) => asked.push(`brightness ${String(v)}`) },
    });
    flow.deliver({ type: "rotate", ticks: 3 });
    flow.deliver({ type: "press" });
    flow.deliver({ type: "rotate", ticks: -2 });
    expect(flow.surface().strip).toEqual({ type: "text", text: "brightness\n78" });
    flow.deliver({ type: "press" });
    expect(flow.surface().strip).toEqual({ type: "text", text: "volume\n53" });
    expect(asked).toEqual(["volume 53", "brightness 78"]);
  });
});
