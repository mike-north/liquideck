/** Check package sources for references to the Stream Deck app's storage. */
import { readFile } from "node:fs/promises";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";

import { findSourceFiles, storageReferences } from "./sdk-only.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const files = await findSourceFiles(root);
const problems = (await Promise.all(files.map(async (file) => storageReferences(relative(root, file), await readFile(file, "utf8"))))).flat();
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exitCode = 1;
} else {
  console.log(`sdk-only: ${String(files.length)} package source files checked.`);
}
