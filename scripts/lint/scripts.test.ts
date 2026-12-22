/** Package checks must include lint so a package can be validated on its own. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("package lint checks", () => {
  for (const name of readdirSync("packages")) {
    it(`${name} exposes lint and includes it in its check`, () => {
      const manifest = JSON.parse(readFileSync(join("packages", name, "package.json"), "utf8")) as { scripts: Record<string, string> };
      expect(manifest.scripts["check:lint"]).toBeTruthy();
      expect(manifest.scripts["fix:lint"]).toBeTruthy();
      expect(manifest.scripts["check"]).toContain("pnpm run check:lint");
    });
  }
});

describe("workspace lint checks", () => {
  it("runs only outside-package lint alongside the package checks", () => {
    const manifest = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> };
    const workspace = manifest.scripts["check:workspace"];
    expect(workspace).toContain('"pnpm run check:lint:workspace"');
    expect(workspace).not.toContain('"pnpm run check:lint"');
    const lint = manifest.scripts["check:lint:workspace"] ?? "";
    expect(lint).toContain('eslint examples');
    expect(lint).toContain('eslint fixtures');
    expect(lint).toContain('eslint scripts --ignore-pattern "scripts/evals/**"');
    expect(lint).toContain('eslint scripts/evals --ignore-pattern "scripts/evals/whole-deck*.ts"');
    expect(lint).toContain('eslint "scripts/evals/whole-deck*.ts"');
    for (const scope of ["packages", "examples", "fixtures", "scripts"]) {
      expect(lint).toContain(`--ignore-pattern "${scope}/**"`);
    }
    expect(manifest.scripts["check:lint"]).toContain("pnpm run check:lint:workspace");
    expect(manifest.scripts["fix:lint"]).toContain("pnpm run fix:lint:workspace");
    expect(manifest.scripts["fix:lint:workspace"]).toBe(lint.split(" && ").map((command) => `${command} --fix`).join(" && "));
  });
});
