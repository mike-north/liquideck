/**
 * Command-line entry point for the "no 1.0" rule.
 *
 * Exits non-zero, naming each offending changeset, when any changeset in the
 * repository's `.changeset` directory declares a `major` release.
 */
import { fileURLToPath } from "node:url";

import { findMajorReleases, readChangesets } from "./no-major-changeset.ts";

const changesets = await readChangesets(fileURLToPath(new URL("../../.changeset/", import.meta.url)));
const offenders = findMajorReleases(changesets);

if (offenders.length === 0) {
  console.log(`no-1.0: ${String(changesets.size)} changeset(s) checked, none declares a major release.`);
} else {
  for (const { file, packageName } of offenders) {
    console.error(`no-1.0: .changeset/${file} declares a major release for ${packageName}.`);
  }
  console.error("Every package stays in 0.x until 1.0 is cut deliberately. Use minor or patch.");
  process.exitCode = 1;
}
