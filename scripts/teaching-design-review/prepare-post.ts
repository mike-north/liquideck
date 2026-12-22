/**
 * Offline preparation of a shared specialist review. Reads the plugin's raw
 * and merged logs, checks head and verdict coverage, and writes a separate
 * posting payload so the unmodified evidence remains available.
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";

import { preparePosting } from "./review-posting.ts";

/** Read JSON without trusting the filesystem's contents as a TypeScript type. */
const json = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));

try {
  const { values } = parseArgs({
    options: {
      "work-area": { type: "string" },
      required: { type: "string" },
      merged: { type: "string" },
      out: { type: "string" },
    },
  });
  if (
    values["work-area"] === undefined ||
    values.required === undefined ||
    values.merged === undefined ||
    values.out === undefined
  ) {
    throw new Error(
      "usage: node scripts/teaching-design-review/prepare-post.ts --work-area <path> --required <path> --merged <path> --out <path>",
    );
  }
  const workArea = values["work-area"];
  const required = json(values.required);
  const state = json(join(workArea, "state.json"));
  if (
    typeof required !== "object" ||
    required === null ||
    !("headSha" in required) ||
    typeof required.headSha !== "string" ||
    !("reviewers" in required) ||
    !Array.isArray(required.reviewers) ||
    !required.reviewers.every(
      (value: unknown): value is string => typeof value === "string",
    ) ||
    typeof state !== "object" ||
    state === null ||
    !("headSha" in state) ||
    state.headSha !== required.headSha
  ) {
    throw new Error(
      "Required-reviewer list and work area must name the same head",
    );
  }
  const raw: Record<string, unknown> = Object.fromEntries(
    readdirSync(join(workArea, "findings"))
      .filter((name) => name.endsWith(".sarif.json"))
      .map((file): [string, unknown] => [
        file.slice(0, -".sarif.json".length),
        json(join(workArea, "findings", file)),
      ]),
  );
  const prepared = preparePosting(
    raw,
    json(values.merged),
    required.headSha,
    required.reviewers,
  );
  // Retain every raw field beside the posting payload, including records omitted by the merge.
  writeFileSync(
    join(dirname(values.out), "raw-findings.json"),
    JSON.stringify(raw, null, 2) + "\n",
  );
  writeFileSync(values.out, JSON.stringify(prepared.log, null, 2) + "\n");
  console.log(
    JSON.stringify(
      {
        rawCount: prepared.rawCount,
        mergedCount: prepared.mergedCount,
        missingFindingIds: prepared.missingFindingIds,
        includesRawList: prepared.includesRawList,
        verdicts: prepared.verdicts,
      },
      null,
      2,
    ),
  );
} catch (error: unknown) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
