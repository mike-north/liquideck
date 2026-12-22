/** A simulator test project remains owned through setup, use, and teardown. */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Remove the project even when the test's operation fails. */
export async function withTemporaryProject<T>(operation: (project: string) => Promise<T>): Promise<T> {
  const project = await mkdtemp(join(tmpdir(), "liquideck-dev-"));
  try {
    return await operation(project);
  } finally {
    await rm(project, { recursive: true, force: true });
  }
}
