/**
 * Material for a PR or an offline historical trial. Reads committed objects
 * only; unavailable revisions fail without fetching or changing a checkout.
 */
import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";

import {
  gatherMaterial,
  renderMaterial,
  type Request,
} from "./review-material.ts";

const { values } = parseArgs({
  options: {
    pr: { type: "string" },
    repo: { type: "string", default: "mike-north/liquideck" },
    base: { type: "string" },
    head: { type: "string" },
  },
});

/** Accept one source of revision identity so a trial cannot silently use a live PR. */
function request(): Request {
  if (
    values.pr !== undefined &&
    /^[1-9]\d*$/.test(values.pr) &&
    values.base === undefined &&
    values.head === undefined
  ) {
    return { pr: Number(values.pr) };
  }
  if (
    values.pr === undefined &&
    values.base !== undefined &&
    values.head !== undefined
  ) {
    return { base: values.base, head: values.head };
  }
  throw new Error(
    "usage: node scripts/teaching-design-review/material.ts (--pr <number> [--repo owner/name] | --base <rev> --head <rev>)",
  );
}

/** Capture whole command output; argument arrays keep prose and paths out of shell code. */
const run = (command: string, args: readonly string[]): string =>
  execFileSync(command, args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });

try {
  const input = request();
  const material = gatherMaterial(
    {
      gh: (...args) => run("gh", [...args, "--repo", values.repo]),
      git: (...args) => run("git", args),
    },
    input,
  );
  const label =
    "pr" in input ? `#${String(input.pr)}` : `${input.base}...${input.head}`;
  console.log(renderMaterial(material, label));
} catch (error: unknown) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
