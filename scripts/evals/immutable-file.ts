/** Atomic exact-byte publication shared by the separate count and whole-deck lifecycles. */
import { randomUUID } from "node:crypto";
import { link, lstat, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

/** Missing is distinct from empty; symlinks are never publication artifacts. */
export async function readPublicationFile(file: string): Promise<string | null> {
  const stat = await lstat(file).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  });
  if (stat === undefined) return null;
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("Publication artifacts must be regular files.");
  const contents = await readFile(file);
  const text = contents.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(contents)) throw new Error("Publication artifacts must retain exact UTF-8 bytes.");
  return text;
}

/** Stage complete bytes before making them visible; immutable artifacts use an exclusive link. */
export async function installPublicationFile(file: string, data: string, before?: string | null): Promise<void> {
  const current = await readPublicationFile(file);
  if (current === data) return;
  if (before === undefined ? current !== null : current !== before) throw new Error(`Conflicting publication artifact ${file}.`);
  const temporary = join(dirname(file), `.${basename(file)}.${randomUUID()}.pending`);
  try {
    await writeFile(temporary, data, { flag: "wx" });
    if (before === undefined) await link(temporary, file);
    else await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

