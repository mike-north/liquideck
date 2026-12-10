/**
 * The refusal command's prerequisite failure is not a failed refusal. An
 * unbuilt checkout must stop before any probe or paid session can start.
 * The isolated copy has package manifests but deliberately no build output.
 */
import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

/** The source checkout supplies only scripts and manifests, never its built packages. */
const ROOT = fileURLToPath(new URL("../../", import.meta.url));

it("reports the missing build and exits not established on an unbuilt checkout", async () => {
  // The workspace lints concurrently; its ignored temp directory keeps it
  // from trying to lint this deliberately incomplete, short-lived checkout.
  const scratch = join(ROOT, "temp");
  await mkdir(scratch, { recursive: true });
  const checkout = await mkdtemp(join(scratch, "unbuilt-refusals-"));
  try {
    await writeFile(join(checkout, "package.json"), '{"type":"module"}\n');
    for (const dir of ["evals", "fixtures", "starter"]) {
      await cp(join(ROOT, "scripts", dir), join(checkout, "scripts", dir), {
        recursive: true,
        filter: (path) => !path.endsWith(".test.ts"),
      });
    }
    // An unbuilt checkout still has core's source, which the graders import for shape rules.
    await cp(join(ROOT, "packages", "core", "src"), join(checkout, "packages", "core", "src"), { recursive: true });
    const testing = join(checkout, "node_modules", "@liquideck", "testing");
    await mkdir(testing, { recursive: true });
    await cp(join(ROOT, "packages", "testing", "package.json"), join(testing, "package.json"));

    // No credential or caller configuration enters this child. Its missing
    // runtime package guarantees that no live refusal probe is reachable.
    const result = spawnSync(process.execPath, ["scripts/evals/check-refusals.ts"], {
      cwd: checkout,
      env: { PATH: dirname(process.execPath), HOME: checkout },
      encoding: "utf8",
      timeout: 10_000,
    });
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(2);
    expect(result.stderr).toMatch(/not established/i);
    expect(result.stderr).toMatch(/@liquideck\/testing.*dist\/index\.js/);
    expect(result.stderr).toContain("pnpm run build");
  } finally {
    await rm(checkout, { recursive: true, force: true });
  }
});
