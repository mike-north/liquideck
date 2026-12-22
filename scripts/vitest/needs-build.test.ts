/** Completion records track the full input inventory and promised outputs. */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { buildInventory, needsBuild, writeBuildRecord } from "./needs-build.ts";
import { TemporaryDirectories } from "./temp-dirs.ts";

const temporary = new TemporaryDirectories();
afterEach(async () => { await temporary.removeAll(); });
let packages: string;
let record: string;

/** Write a fixture file, creating its parent. */
function write(dir: string, file: string, content = "x"): void {
  const path = join(dir, file);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, content);
}

/** An initially complete package with a CLI and declaration. */
function pkg(name: string): string {
  const dir = join(packages, name);
  write(dir, "package.json", JSON.stringify({ name, exports: { ".": { types: "./dist/index.d.ts", default: "./dist/index.js" } }, bin: { a: "./dist/cli.js" } }));
  write(dir, "tsconfig.build.json");
  write(dir, "api-extractor.json");
  write(dir, "src/index.ts");
  write(dir, "dist/index.js");
  write(dir, "dist/index.d.ts");
  write(dir, "dist/cli.js");
  return dir;
}

/** Record a successful build of the current fixture. */
function complete(shared: readonly string[] = []): void {
  writeBuildRecord(packages, shared, record, buildInventory(packages, shared));
}

beforeEach(() => {
  const root = temporary.makeSync(join(tmpdir(), "liquideck-needs-build-"));
  packages = join(root, "packages");
  record = join(root, "complete.json");
  mkdirSync(packages);
});

describe("needsBuild", () => {
  it("rebuilds when the checked API report changes", () => {
    const dir = pkg("a");
    write(dir, "etc/a.api.md", "before");
    complete();
    write(dir, "etc/a.api.md", "after");
    expect(needsBuild(packages, [], record)).toBe(true);
  });

  it("rebuilds when a previously built source is deleted", () => {
    const dir = pkg("a");
    write(dir, "src/removed.ts");
    complete();
    rmSync(join(dir, "src/removed.ts"));
    expect(needsBuild(packages, [], record)).toBe(true);
  });

  it.each(["dist/cli.js", "dist/index.d.ts"])("rebuilds when required output %s is missing", (missing) => {
    const dir = pkg("a");
    complete();
    rmSync(join(dir, missing));
    expect(needsBuild(packages, [], record)).toBe(true);
  });

  it("rebuilds without a successful completion record", () => {
    pkg("a");
    expect(needsBuild(packages, [], record)).toBe(true);
  });

  it.each(["src/deep/new.ts", "package.json", "tsconfig.build.json", "api-extractor.json"])("rebuilds after %s changes", (file) => {
    const dir = pkg("a");
    complete();
    write(dir, file, file === "package.json" ? '{"name":"changed"}' : "changed");
    expect(needsBuild(packages, [], record)).toBe(true);
  });

  it("rebuilds when a shared input changes", () => {
    pkg("a");
    const base = join(packages, "tsconfig.base.json");
    writeFileSync(base, "before");
    complete([base]);
    writeFileSync(base, "after");
    expect(needsBuild(packages, [base], record)).toBe(true);
  });

  it("reuses a completed build with unchanged inputs and outputs", () => {
    pkg("a");
    pkg("b");
    complete();
    expect(needsBuild(packages, [], record)).toBe(false);
  });

  it("refuses to record a build whose sources changed while it ran", () => {
    const dir = pkg("a");
    const before = buildInventory(packages, []);
    write(dir, "src/index.ts", "changed");
    expect(() => { writeBuildRecord(packages, [], record, before); }).toThrow("changed during the build");
  });
});
