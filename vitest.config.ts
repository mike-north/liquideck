/**
 * Vitest configuration for the whole workspace.
 *
 * Each package under `packages/` and each sample user project under
 * `examples/` is its own Vitest project, and the workspace scripts under
 * `scripts/` form one more, as does deck-kit's example project (its tests
 * teach how a deck is tested, so they must keep passing). Vitest only strips types; `tsc`
 * type-checks every test file through each project's `tsconfig.json`.
 *
 * The packages are built first, when they need it, because some tests run
 * them as a consumer does (see `scripts/vitest/ensure-built.ts`). A
 * project's own `test` script runs this configuration for just that project,
 * so a project and the root run alike.
 */
import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: ["scripts/vitest/ensure-built.ts"],
    projects: [
      "packages/*",
      "examples/*",
      "fixtures/*",
      {
        // The example project the deck-kit skills quote. `@ofocus/sdk` is not
        // installed, so the examples' import of it resolves to a stand-in.
        oxc: { jsx: { runtime: "automatic", importSource: "@liquideck/core" } },
        resolve: { alias: { "@ofocus/sdk": fileURLToPath(new URL("scripts/deck-kit/examples/ofocus-stand-in.ts", import.meta.url)) } },
        test: {
          name: "deck-kit-examples",
          include: ["deck-kit/examples/test/**/*.test.{ts,tsx}"],
          // Importing examples can touch native APIs. Apply the restriction to the worker before collection.
          pool: "forks",
          execArgv: ["--permission", `--allow-fs-read=${import.meta.dirname}`],
          sequence: { setupFiles: "list" },
          setupFiles: ["scripts/deck-kit/require-no-child-process.ts", "scripts/deck-kit/fake-example-commands.ts"],
        },
      },
      {
        test: {
          name: "workspace",
          include: ["scripts/**/*.test.ts"],
        },
      },
    ],
  },
});
