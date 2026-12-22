/** Executable discovery for workspace checks. */
import { access, constants } from "node:fs/promises";
import { delimiter, join } from "node:path";

/** Search the listed PATH directories. An empty entry never implies the working directory. */
export async function onPath(command: string): Promise<boolean> {
  const path = process.env["PATH"] ?? "";
  for (const dir of path.split(delimiter).filter((entry) => entry !== "")) {
    try {
      await access(join(dir, command), constants.X_OK);
      return true;
    } catch {
      // An inaccessible candidate does not rule out later directories.
    }
  }
  return false;
}
