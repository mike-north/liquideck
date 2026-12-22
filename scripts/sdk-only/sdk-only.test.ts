/** Tests the package source boundary against direct references to app storage. */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { findSourceFiles, storageReferences } from "./sdk-only.ts";

describe("storage reference variants", () => {
  it.each([
    'const id = "com.elgato.StreamDeck";',
    'const path = `${base}/COM.ELGATO.STREAMDECK`;',
    'const path = "profilesv4";',
    'const ProfilesV2Dir = "somewhere";',
    String.raw`const path = "..\\..\\profiles";`,
    'const path = join("..", "..", "pRoFiLeS");',
  ])("rejects %s with its location", (source) => {
    expect(storageReferences("file.ts", `const safe = 1;\n${source}`)).toEqual([
      expect.stringMatching(/^file\.ts:2:.*SDK/),
    ]);
  });

  it("allows a single climb to the plugin's profiles", () => {
    expect(storageReferences("file.ts", 'const path = "../profiles";')).toEqual([]);
  });

  it("explains how to address a comment mentioning app storage", () => {
    expect(storageReferences("file.ts", "// ProfilesV2 belongs to the app")).toEqual([
      expect.stringContaining("If this is a comment describing the app, reword it."),
    ]);
  });
});

describe("storageReferences", () => {
  it.each([
    'const p = "Application Support/com.elgato.StreamDeck";',
    'const p = join("Application Support", "COM.ELGATO.STREAMDECK");',
    'const p = "ProfilesV2";',
    'const p = "ProfilesV3";',
    'const p = "../../../Profiles/example";',
    'const p = join("..", "..", "..", "Profiles");',
  ])("reports a forbidden reference and its location: %s", (source) => {
    expect(storageReferences("packages/example/src/file.ts", `const safe = 1;\n${source}`)).toEqual([
      expect.stringMatching(/^packages\/example\/src\/file\.ts:2:.*SDK/i),
    ]);
  });

  it("reports the first matching line when path arguments span lines", () => {
    const source = 'const p = join(\n  "Application Support",\n  "com.elgato.StreamDeck"\n);';
    expect(storageReferences("file.ts", source)).toEqual([expect.stringMatching(/^file\.ts:3:.*SDK/i)]);
  });

  it("allows ordinary source paths", () => {
    expect(storageReferences("file.ts", 'const p = join("..", "profiles");\nconst label = "Profiles";')).toEqual([]);
  });

  it("reports each matching line", () => {
    expect(storageReferences("file.ts", '"ProfilesV2";\n"ProfilesV3";')).toHaveLength(2);
  });
});

it("accepts the current package sources", async () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const files = await findSourceFiles(root);
  expect(files.length).toBeGreaterThan(0);
  const problems = (await Promise.all(files.map(async (file) => storageReferences(file, await readFile(file, "utf8"))))).flat();
  expect(problems).toEqual([]);
});
