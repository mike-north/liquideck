/** Ownership of disposable test roots, independent of their contents. */
import { mkdtempSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";

/** Tracks only directories created by this instance for later teardown. */
export class TemporaryDirectories {
  /** Roots that have been handed to the test. */
  private readonly roots: string[] = [];

  /** Create and remember a root before the caller starts populating it. */
  async make(prefix: string): Promise<string> {
    const root = await mkdtemp(prefix);
    this.roots.push(root);
    return root;
  }

  /** Create and remember a root for synchronous test setup. */
  makeSync(prefix: string): string {
    const root = mkdtempSync(prefix);
    this.roots.push(root);
    return root;
  }

  /** Claim a known path only if no other owner already has it. */
  async reserve(root: string): Promise<void> {
    await mkdir(root, { mode: 0o700 });
    this.roots.push(root);
  }

  /** Remove the roots this instance created, including after failed tests. */
  async removeAll(): Promise<void> {
    await Promise.all(this.roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  }
}
