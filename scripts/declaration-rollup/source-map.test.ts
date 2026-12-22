/** Package source maps must let a debugger read sources from the map alone. */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import { findMapProblems, findSourcesWithoutContent, findUnmappedScripts } from "./source-map.ts";

describe("findSourcesWithoutContent", () => {
  it("rejects the source reference emitted for the published plugin before embedding", () => {
    const source = "../../src/live/build-deck.ts";

    expect(findSourcesWithoutContent("dist/live/build-deck.js.map", { sources: [source] })).toEqual([source]);
  });

  it("uses embedded content at the matching source index, including an empty source", () => {
    const map = {
      sources: ["../src/embedded.ts", "../src/missing.ts", "../src/empty.ts"],
      sourcesContent: ["export {};", null, ""],
    };

    expect(findSourcesWithoutContent("dist/index.js.map", map)).toEqual(["../src/missing.ts"]);
  });

  // A reference to a file has to be resolved exactly as every reader would resolve it.
  it.each([
    "../src/index.ts",
    "../src//index.ts",
    "file:../src/index.ts",
    "../src%2Findex.ts",
    "../../package/src/index.ts",
    "https://example.com/index.ts",
  ])("rejects the unembedded reference %s without resolving it", (source) => {
    expect(findSourcesWithoutContent("dist/index.js.map", { sourceRoot: "../src", sources: [source] })).toEqual([source]);
  });

  it("rejects an indexed map, whose sections could name sources it does not hold", () => {
    const map = { sources: [], sections: [{ offset: { line: 0, column: 0 }, map: { sources: ["../outside.ts"] } }] };

    expect(() => findSourcesWithoutContent("dist/index.js.map", map)).toThrow("is an indexed map");
  });

  it("rejects a map without a usable source list", () => {
    expect(() => findSourcesWithoutContent("dist/index.js.map", {})).toThrow("has no valid sources list");
  });
});

describe("findUnmappedScripts", () => {
  it("names packed JavaScript whose map was left out", () => {
    const files = new Set(["dist/live/build-deck.js", "dist/index.js", "dist/index.js.map", "dist/bin.mjs", "dist/index.d.ts"]);

    expect(findUnmappedScripts(files)).toEqual(["dist/live/build-deck.js", "dist/bin.mjs"]);
  });
});

describe("findMapProblems", () => {
  it.each(["dist/index.js.map", "dist/index.d.ts.map"])("rejects %s when its source is packed but not embedded", async (mapPath) => {
    const packageDir = await mkdtemp(join(tmpdir(), "liquideck-maps-"));
    onTestFinished(() => rm(packageDir, { recursive: true, force: true }));
    for (const [path, text] of [["src/index.ts", "export {};"], [mapPath, JSON.stringify({ sources: ["../src/index.ts"] })]] as const) {
      await mkdir(dirname(join(packageDir, path)), { recursive: true });
      await writeFile(join(packageDir, path), text);
    }

    expect(await findMapProblems(packageDir, ["src/index.ts", mapPath])).toEqual([`${mapPath} does not embed ../src/index.ts.`]);
  });
});
