/** The CI summary must distinguish routes proved installable from skipped routes. */
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const CHECK = fileURLToPath(new URL("./check.ts", import.meta.url));

/** Run the real entry point with deterministic platform and registry answers. */
function runCheck(registryStatus: 200 | 503): SpawnSyncReturns<string> {
  const preload = `
    Object.defineProperty(process, "platform", { value: "linux" });
    globalThis.fetch = async () => new Response(
      JSON.stringify({ versions: { "999.0.0": {} }, "dist-tags": { latest: "999.0.0" } }),
      { status: ${String(registryStatus)} },
    );
  `;
  return spawnSync(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(preload)}`, CHECK], {
    encoding: "utf8",
    timeout: 10_000,
  });
}

describe("integrations guide check summary", () => {
  it.each([
    { registryStatus: 200, coverage: "some" },
    { registryStatus: 503, coverage: "none" },
  ] as const)("counts dependency checks, not whole routes, when $coverage of them pass", ({ registryStatus, coverage }) => {
    const result = runCheck(registryStatus);
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");

    // Derive counts from the per-route findings so additions to the guide need no fixture updates.
    const verified = result.stdout.match(/^integrations-guide: ok:/gm)?.length ?? 0;
    const skipped = result.stdout.match(/^integrations-guide: skipped:/gm)?.length ?? 0;
    expect(skipped).toBeGreaterThan(0);
    if (coverage === "some") {
      expect(verified).toBeGreaterThan(0);
    } else {
      expect(verified).toBe(0);
    }
    expect(result.stdout.trimEnd().split("\n").at(-1)).toBe(
      `integrations-guide: not every route was verified: ${String(verified)} dependency check(s) passed, ${String(skipped)} skipped (see above).`,
    );
  });
});
