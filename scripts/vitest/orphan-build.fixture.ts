/** A build stage that remains alive until its fixture explicitly releases it. */
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2] ?? "";
writeFileSync(join(root, "emitted"), "emitted");
while (!existsSync(join(root, "continue"))) await new Promise((done) => setTimeout(done, 10));
writeFileSync(join(root, "orphan-finished"), "finished");
