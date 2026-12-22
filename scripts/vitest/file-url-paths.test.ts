/** Repository commands must find the same files beneath URL-encoded checkout names. */
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, expect, it } from "vitest";

import { TemporaryDirectories } from "./temp-dirs.ts";

/** Own the disposable checkout and process home, including after a failed assertion. */
const temporary = new TemporaryDirectories();
let checkout: string;
let home: string;

beforeEach(async () => {
  const root = await temporary.make(join(tmpdir(), "liquideck-file-url-"));
  checkout = join(root, "checkout #%");
  home = join(root, "home");
  await mkdir(home);
});

afterEach(async () => {
  await temporary.removeAll();
});

/** Copy real scripts so Node sees a file URL with the encoded checkout name. */
async function copyScripts(paths: readonly string[]): Promise<void> {
  for (const path of paths) {
    const destination = join(checkout, path);
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(new URL(`../../${path}`, import.meta.url), destination);
  }
}

/** Run only repository tooling in the disposable tree, with its own home. */
function run(path: string): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, [path], {
    cwd: checkout,
    env: { ...process.env, HOME: home },
    encoding: "utf8",
    timeout: 5_000,
  });
}

it("checks the starter in a checkout with spaces, # and %", async () => {
  await copyScripts([
    "scripts/starter/check.ts",
    "scripts/starter/starter.ts",
    "scripts/fixtures/scenario.ts",
    "scripts/fixtures/workdir.ts",
  ]);
  // An empty package inventory and identical standalone manifests need no build or install.
  await mkdir(join(checkout, "packages"));
  await writeFile(join(checkout, "pnpm-workspace.yaml"), "packages: []\n");
  for (const project of ["fixtures/counter-only", "deck-kit/skills/start-a-project/starter"]) {
    const directory = join(checkout, project);
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, "package.json"), '{\n  "name": "counter-only"\n}\n');
    await writeFile(join(directory, "tsconfig.json"), "{}\n");
  }

  const result = run("scripts/starter/check.ts");
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain("is what fixtures/counter-only makes");
});

it("cleans build output below an encoded checkout and package name", async () => {
  await copyScripts(["scripts/clean/clean.ts"]);
  const packageDir = join(checkout, "packages", "test #%");
  const dist = join(packageDir, "dist");
  const manifest = join(packageDir, "package.json");
  await mkdir(dist, { recursive: true });
  await writeFile(join(dist, "index.js"), "");
  await writeFile(manifest, "{}");

  const result = run("scripts/clean/clean.ts");
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout.trim()).toBe("clean: removed 1 path(s).");
  await expect(readFile(join(dist, "index.js"))).rejects.toMatchObject({ code: "ENOENT" });
  await expect(readFile(manifest, "utf8")).resolves.toBe("{}");
});
