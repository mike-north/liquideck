/** The guide check reports which routes it can verify in the current environment. */
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const CHECK = fileURLToPath(new URL("./check.ts", import.meta.url));

/** Run the real entry point with deterministic platform and registry answers. */
function runCheck(
  registryStatus: 200 | 503,
  options: { readonly platform?: "darwin" | "linux"; readonly cwd?: string; readonly path?: string } = {},
): SpawnSyncReturns<string> {
  const preload = `
    Object.defineProperty(process, "platform", { value: ${JSON.stringify(options.platform ?? "linux")} });
    globalThis.fetch = async () => new Response(
      JSON.stringify({ versions: { "999.0.0": {} }, "dist-tags": { latest: "999.0.0" } }),
      { status: ${String(registryStatus)} },
    );
  `;
  return spawnSync(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(preload)}`, CHECK], {
    cwd: options.cwd,
    env: options.path === undefined ? process.env : { ...process.env, PATH: options.path },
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

describe("integrations guide command lookup", () => {
  it("requires execute permission in a listed directory and ignores empty PATH entries", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "liquideck-guide-path-"));
    try {
      const first = join(cwd, "first tools");
      const second = join(cwd, "second tools");
      await mkdir(first);
      await mkdir(second);
      await writeFile(join(cwd, "osascript"), "", { mode: 0o700 });
      await writeFile(join(first, "osascript"), "", { mode: 0o600 });
      const options = { platform: "darwin", cwd, path: [first, "", second].join(delimiter) } as const;

      const missing = runCheck(200, options);
      expect(missing.status).toBe(1);
      expect(missing.stdout).toContain("integrations-guide: FAILED: command osascript: not found on the PATH");

      await writeFile(join(second, "osascript"), "", { mode: 0o700 });
      const found = runCheck(200, options);
      expect(found.status).toBe(0);
      expect(found.stdout).toContain("integrations-guide: ok: command osascript: on the PATH");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});
