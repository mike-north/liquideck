/** Test that both test-build entry points discard output for removed sources. */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vitest";

import { ensureBuilt } from "./ensure-built.ts";
import { TemporaryDirectories } from "./temp-dirs.ts";

const temporary = new TemporaryDirectories();
afterEach(async () => { await temporary.removeAll(); });

for (const change of ["delete", "rename"] as const) {
  it(`rebuilds startup output after a source ${change}`, async () => {
    const root = temporary.makeSync(join(tmpdir(), "liquideck-stale-startup-"));
    const packages = join(root, "packages");
    const dir = join(packages, "a");
    const oldOutput = join(dir, "dist/old.js");
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "a", exports: { ".": "./dist/index.js" } }));
    writeFileSync(join(dir, "src/index.ts"), "index");
    writeFileSync(join(dir, "src/old.ts"), "old");
    let builds = 0;
    const emitCurrentSources = (): void => {
      builds += 1;
      mkdirSync(join(dir, "dist"), { recursive: true });
      for (const source of readdirSync(join(dir, "src"))) {
        writeFileSync(join(dir, "dist", source.replace(/\.ts$/, ".js")), "built");
      }
    };
    const run = (build: () => void): Promise<void> =>
      ensureBuilt(packages, [], join(root, "lock"), join(root, "record"), build);
    await run(() => {
      emitCurrentSources();
      // The initial callback emits this output even if its source is gone.
      writeFileSync(oldOutput, "initial build");
    });
    expect(existsSync(oldOutput)).toBe(true);
    if (change === "delete") rmSync(join(dir, "src/old.ts"));
    else renameSync(join(dir, "src/old.ts"), join(dir, "src/new.ts"));
    await run(emitCurrentSources);
    expect(builds).toBe(2);
    expect(existsSync(oldOutput)).toBe(false);
    expect(existsSync(join(dir, "dist/new.js"))).toBe(change === "rename");
  });

  it(`rebuilds focused output after a source ${change}`, () => {
    const root = temporary.makeSync(join(tmpdir(), "liquideck-stale-focused-"));
    const dir = join(root, "packages/core");
    const bin = join(root, "bin");
    mkdirSync(join(dir, "src"), { recursive: true });
    mkdirSync(bin);
    writeFileSync(join(bin, "package.json"), JSON.stringify({ type: "commonjs" }));
    cpSync(fileURLToPath(new URL(".", import.meta.url)), join(root, "scripts/vitest"), { recursive: true });
    writeFileSync(join(root, "package.json"), JSON.stringify({ type: "module" }));
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "@liquideck/core" }));
    writeFileSync(join(dir, "src/index.ts"), "index");
    writeFileSync(join(dir, "src/old.ts"), "old");
    // The fake Nx build writes current sources without clearing old output, unlike
    // the real targets (which clear their output first), so it exercises only the
    // clearing in focused.ts.
    writeFileSync(join(bin, "pnpm"), `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
if (process.argv.includes("nx")) {
  const dir = path.join(process.cwd(), "packages/core");
  fs.mkdirSync(path.join(dir, "dist"), { recursive: true });
  for (const source of fs.readdirSync(path.join(dir, "src"))) fs.writeFileSync(path.join(dir, "dist", source.replace(/\\.ts$/, ".js")), "built");
  fs.appendFileSync(path.join(process.cwd(), "builds"), "build\\n");
}
`, { mode: 0o755 });
    expect(spawnSync("git", ["init", "-q"], { cwd: root }).status).toBe(0);
    const run = (): void => {
      const result = spawnSync(process.execPath, [join(root, "scripts/vitest/focused.ts"), "@liquideck/core"], {
        cwd: root, encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env["PATH"] ?? ""}` },
      });
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
    };
    run();
    if (change === "delete") rmSync(join(dir, "src/old.ts"));
    else renameSync(join(dir, "src/old.ts"), join(dir, "src/new.ts"));
    run();
    expect(readFileSync(join(root, "builds"), "utf8").trim().split("\n")).toHaveLength(2);
    expect(existsSync(join(dir, "dist/old.js"))).toBe(false);
    expect(existsSync(join(dir, "dist/new.js"))).toBe(change === "rename");
  });
}
