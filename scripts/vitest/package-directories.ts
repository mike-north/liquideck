/** Discover package directories, excluding leftovers from removed packages. */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** Directories with manifests, in stable order. */
export function packageDirectories(packagesDir: string): string[] {
  return readdirSync(packagesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(packagesDir, entry.name, "package.json")))
    .map((entry) => join(packagesDir, entry.name))
    .sort();
}
