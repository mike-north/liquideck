/**
 * Command-line entry point that gathers the API review material for one pull
 * request on `mike-north/liquideck` and prints it as Markdown.
 *
 * Usage: `node scripts/api-review/material.ts --pr <number> [--repo owner/name]`
 *
 * Reads the pull request's metadata through `gh`, then lists its changed files,
 * diffs its committed API reports, and reads the reports and the changed
 * symbols' source files through `git` over the pull request's base and head
 * commits (fetching them first when the local clone lacks them), so a pull
 * request of any size is read completely. Prints nothing but a note, and
 * exits 0, when the pull request changes no API report; that is the
 * reviewer's "nothing to review" signal. When the changed-file list can't be
 * read completely it exits non-zero instead.
 */
import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";

import { renderMaterial } from "./api-review.ts";
import { gatherMaterial } from "./pull-request.ts";

const { values } = parseArgs({
  options: {
    pr: { type: "string" },
    repo: { type: "string", default: "mike-north/liquideck" },
  },
});

if (values.pr === undefined || !/^\d+$/.test(values.pr)) {
  console.error("usage: node scripts/api-review/material.ts --pr <number> [--repo owner/name]");
  process.exit(2);
}
const repo = values.repo;
const prNumber = Number(values.pr);

const run = (command: string, args: readonly string[]): string =>
  execFileSync(command, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });

const material = gatherMaterial(
  {
    gh: (...args) => run("gh", [...args, "--repo", repo]),
    git: (...args) => run("git", args),
  },
  prNumber,
);

if (material === undefined) {
  console.log(`api-review: #${String(prNumber)} changes no API report; nothing to review.`);
} else {
  console.log(renderMaterial(material));
}
