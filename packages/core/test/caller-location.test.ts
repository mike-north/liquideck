/** Unnamed definitions retain the author's call site after sharing stack parsing. */
import { expect, it } from "vitest";
import { callerLocation } from "../src/caller-location.js";
import { reaction, state } from "../src/index.js";
import { reactionDefinition } from "../src/reaction.js";
import { stateDefinition } from "../src/state.js";

it("names unnamed state and reaction definitions for the caller, not their definer", () => {
  const ui = state({ initial: false, on: { on: () => true } });
  const entry = reaction({ read: () => undefined, enter: [] });
  expect(stateDefinition(ui).name).toMatch(/^test\/caller-location.test.ts:\d+$/);
  expect(reactionDefinition(entry).name).toMatch(/^test\/caller-location.test.ts:\d+$/);
});

it("excludes a definer whose URL encodes characters that its stack frame spells out", () => {
  // A checkout path with a space is encoded in the module URL, while a stack frame can name the plain path.
  const encoded = import.meta.url.replace("caller-location.test", "%63aller-location.test");
  expect(callerLocation(encoded, "fallback")).not.toContain("caller-location.test.ts");
});
