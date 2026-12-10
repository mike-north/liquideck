/**
 * Command-line entry point for `pnpm clean`.
 *
 * Removes everything a build, a deck pack or a check leaves behind, so the
 * next build starts from the committed tree alone. It never touches
 * `node_modules`, `scratch/` or any file git tracks: those are not build
 * output, and `pnpm install` or the author owns them.
 */
import { globSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** Where build output lands, relative to the workspace root. */
const BUILD_OUTPUT = [
  "packages/*/dist", // compiled JS, declaration rollups
  "packages/*/temp", // api-extractor's working copies of the API report
  "examples/*/dist", // an example's build output
  "temp", // api-extractor's doc model for build:docs
  "docs/api", // the generated API docs
  "coverage", // vitest coverage output
  ".eslintcache", // eslint's cache
];

const root = fileURLToPath(new URL("../../", import.meta.url));
const removed = globSync(BUILD_OUTPUT, { cwd: root });
for (const path of removed) {
  // Glob results are literal filesystem names and may contain URL delimiters.
  rmSync(join(root, path), { recursive: true, force: true });
}
console.log(`clean: removed ${String(removed.length)} path(s).`);
