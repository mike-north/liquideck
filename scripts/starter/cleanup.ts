/** Disposal of a test's own temporary directory, with opt-in failure evidence. */
import { rm } from "node:fs/promises";

/** Remove the owned directory, unless a failed test explicitly asks to retain it. */
export async function cleanupScratch(dir: string, failed: boolean, keepOnFailure: boolean, report: (message: string) => void): Promise<void> {
  if (failed && keepOnFailure) {
    report(`Kept failed test directory: ${dir}`);
    return;
  }
  await rm(dir, { recursive: true, force: true });
}
