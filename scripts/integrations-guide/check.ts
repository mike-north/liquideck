/**
 * Command-line entry point for the integrations guide check.
 *
 * Usage: `node scripts/integrations-guide/check.ts`
 *
 * Reads every entry under `deck-kit/integrations/`, verifies each route
 * table row is installable (npm registry, or the `PATH` on macOS) and that
 * no route is named in prose without a row, prints one line per finding and
 * exits non-zero on any failure. An unreachable registry is printed as a
 * skip and does not fail the check, so the rest of `pnpm run check` can
 * proceed. The summary distinguishes verification coverage from exit status.
 */
import { access, constants } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

import { checkGuide, formatReport, npmRegistryLookup, readGuide, reportOk } from "./integrations-guide.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const guideDir = join(root, "deck-kit", "integrations");

/** Whether an executable of that name sits in any `PATH` directory. */
async function onPath(command: string): Promise<boolean> {
  for (const dir of (process.env["PATH"] ?? "").split(delimiter).filter((entry) => entry !== "")) {
    try {
      await access(join(dir, command), constants.X_OK);
      return true;
    } catch {
      // not in this directory
    }
  }
  return false;
}

const report = await checkGuide(await readGuide(guideDir), {
  platform: process.platform,
  registry: npmRegistryLookup(),
  command: onPath,
});

for (const line of formatReport(report)) {
  console.log(line);
}

if (reportOk(report)) {
  const skipped = report.verdicts.filter((verdict) => verdict.status === "skipped").length;
  const verified = report.verdicts.length - skipped;
  const summary = skipped === 0
    ? `${String(verified)} route(s) checked, every route is installable.`
    : `not every route was verified: ${String(verified)} dependency check(s) passed, ${String(skipped)} skipped (see above).`;
  console.log(`integrations-guide: ${summary}`);
} else {
  const failed = report.verdicts.filter((verdict) => verdict.status === "failed").length;
  console.error(`integrations-guide: ${String(report.malformed.length + report.unlisted.length + failed)} problem(s) in deck-kit/integrations.`);
  process.exitCode = 1;
}
