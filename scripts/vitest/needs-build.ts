/** Input inventories and completion records for workspace test builds. */
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

import { packageDirectories } from "./package-directories.ts";

/** The build inputs shared by full and focused test builds. */
export function packageInputs(dir: string, sharedInputs: readonly string[] = []): string[] {
  return [
    join(dir, "src"), join(dir, "package.json"), join(dir, "tsconfig.build.json"), join(dir, "etc"), ...sharedInputs,
    ...readdirSync(dir).filter((name) => name.startsWith("api-extractor") && name.endsWith(".json")).sort().map((name) => join(dir, name)),
  ];
}

/** Files under a path in stable order; a missing path contributes no files. */
function filesUnder(path: string): string[] {
  if (!existsSync(path)) return [];
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).sort().flatMap((name) => filesUnder(join(path, name)));
}

/** Hash file names and contents, detecting additions and removals as well as edits. */
export function digest(base: string, paths: readonly string[]): string {
  const hash = createHash("sha256");
  for (const file of paths.flatMap(filesUnder)) {
    hash.update(relative(base, file)).update("\0").update(readFileSync(file)).update("\0");
  }
  return hash.digest("hex");
}

/** A package's input identity and the paths its manifest promises consumers. */
interface PackageRecord {
  readonly dir: string;
  readonly inputs: string;
  readonly outputs: readonly string[];
}

/** Version 2 records come from a build path that validates both inventories. */
const RECORD_VERSION = 2;

/** The canonical completion record binds validation semantics to the input inventory. */
function serializeBuildRecord(inventory: readonly PackageRecord[]): string {
  return JSON.stringify({ version: RECORD_VERSION, inventory });
}

/** Recursively collect local paths in the relevant package manifest fields. */
function pathsIn(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(pathsIn);
  if (value !== null && typeof value === "object") return Object.values(value).flatMap(pathsIn);
  return [];
}

/** The complete current inventory, ordered independently of filesystem enumeration. */
export function buildInventory(packagesDir: string, sharedInputs: readonly string[]): PackageRecord[] {
  return packageDirectories(packagesDir).map((dir) => {
    const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Record<string, unknown>;
    const declared = [...new Set([manifest["main"], manifest["types"], manifest["bin"], manifest["exports"]].flatMap(pathsIn))];
    if (declared.some((path) => path.includes("*"))) throw new Error(`${dir} declares a wildcard output that cannot be checked.`);
    const outputs = declared.map((path) => resolve(dir, path)).sort();
    return { dir: basename(dir), inputs: digest(dir, packageInputs(dir, sharedInputs)), outputs };
  });
}

/** Whether the last successful build still matches its inputs and promised outputs. */
export function needsBuild(packagesDir: string, sharedInputs: readonly string[], record: string): boolean {
  try {
    const current = buildInventory(packagesDir, sharedInputs);
    const saved: unknown = JSON.parse(readFileSync(record, "utf8"));
    return JSON.stringify(saved) !== serializeBuildRecord(current) || current.some((pkg) => pkg.outputs.some((path) => !existsSync(path)));
  } catch (error) {
    if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === "ENOENT") return true;
    throw error;
  }
}

/** Atomically record a successful build when the inventories agree and all declared outputs exist. */
export function writeBuildRecord(packagesDir: string, sharedInputs: readonly string[], record: string, before: readonly PackageRecord[]): void {
  const after = buildInventory(packagesDir, sharedInputs);
  if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error("Build inputs changed during the build; retry the test run.");

  const missing = before.flatMap((pkg) => pkg.outputs.filter((path) => !existsSync(path)));
  if (missing.length > 0) throw new Error(`Build did not produce required outputs: ${missing.join(", ")}`);
  mkdirSync(dirname(record), { recursive: true });
  const temporary = `${record}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, serializeBuildRecord(before));
    renameSync(temporary, record);
  } finally {
    rmSync(temporary, { force: true });
  }
}
