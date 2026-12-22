/** Exercise startup against a disposable package tree with a controllable build. */
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { ensureBuilt } from "./ensure-built.ts";

const [root = "", mode = ""] = process.argv.slice(2);
const packages = join(root, "packages");
try {
  await ensureBuilt(packages, [], join(root, "build.lock"), join(root, "complete.json"), async (holder) => {
    appendFileSync(join(root, "builds"), `${mode}\n`);
    mkdirSync(join(packages, "a/dist"), { recursive: true });
    writeFileSync(join(packages, "a/dist/index.js"), "built");
    if (mode === "orphan") {
      await holder.run(process.execPath, [fileURLToPath(new URL("./orphan-build.fixture.ts", import.meta.url)), root]);
    }
    if (mode === "fail") {
      writeFileSync(join(root, "emitted"), "emitted");
      while (!existsSync(join(root, "continue"))) await new Promise((done) => setTimeout(done, 10));
      throw new Error("validation failed");
    }
    await new Promise((done) => setTimeout(done, 100));
  });
} catch {
  process.exitCode = 1;
}
