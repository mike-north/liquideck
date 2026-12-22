/** Guards the release workflow's action identities and credential boundaries. */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const workflow = readFileSync(".github/workflows/release.yml", "utf8");
const version = workflow.split("  version:\n")[1]?.split("  publish:\n")[0] ?? "";
const publish = workflow.split("  publish:\n")[1] ?? "";

describe("release workflow", () => {
  it("runs only pinned actions with their version recorded", () => {
    const allowed = new Set([
      "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1",
      "pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115 # v6.1.1",
      "actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0",
      "changesets/action@a45c4d594aa4e2c509dc14a9f2b3b67ba3780d0d # v1.9.0",
    ]);
    for (const file of ["release.yml", "ci.yml", "no-1.0.yml"]) {
      const content = readFileSync(`.github/workflows/${file}`, "utf8");
      const uses = [...content.matchAll(/^\s*(?:- )?uses: (.+)$/gm)].map((match) => match[1]);
      expect(uses.length).toBeGreaterThan(0);
      for (const action of uses) expect(allowed.has(action ?? "")).toBe(true);
    }
  });

  it("keeps versioning and publishing in separate permission scopes", () => {
    expect(version).toContain("contents: write");
    expect(version).toContain("pull-requests: write");
    expect(version).not.toContain("id-token:");
    expect(version).not.toContain("NPM_TOKEN");
    expect(version).not.toContain("publish: pnpm");
    expect(publish).toContain("contents: write");
    expect(publish).toContain("permissions:\n      contents: write\n    steps:");
    expect(publish).not.toContain("pull-requests: write");
    expect(workflow).not.toContain("id-token:");
    expect(workflow.match(/NPM_TOKEN: \$\{\{ secrets\.NPM_TOKEN \}\}/g)).toHaveLength(1);
    expect(publish).toMatch(/run: pnpm run build[\s\S]*publish: pnpm exec changeset publish[\s\S]*env:\n\s+GITHUB_TOKEN:.*\n\s+NPM_TOKEN:/);
  });

  it("publishes only when versioning reports no pending changesets", () => {
    expect(version).toContain("has_changesets: ${{ steps.changesets.outputs.hasChangesets }}");
    expect(publish).toContain("needs: version");
    expect(publish).toContain("if: needs.version.outputs.has_changesets == 'false'");
  });
});
