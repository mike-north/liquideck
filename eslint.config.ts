/**
 * ESLint configuration for the whole workspace.
 *
 * Every TypeScript file, runtime or test, is linted with typescript-eslint's
 * strict type-checked rule set, and every doc comment must be valid TSDoc so
 * API Extractor and API Documenter can read it.
 *
 * `experiments/` holds the Phase 1 lab code and is not part of the build.
 * `scenarios/<name>/change/` holds recorded changes to fixture user projects: file
 * after-states that only make sense once applied to a fixture copy, which is
 * where the fixture runner type-checks and tests them.
 * `scenarios/<name>/results/code/` holds the code each eval run was scored on,
 * kept to be read and quoted: it belongs to no workspace project and need not
 * compile against this one.
 * `deck-kit/examples/` is the example project the plugin's skills quote. It
 * imports a package this repository does not install (`@ofocus/sdk`), so it
 * belongs to no project the type-aware rules can load. The deck-kit check
 * (`pnpm run check:deck-kit`) type-checks it through
 * `scripts/deck-kit/examples/`, with a stand-in for that package.
 * `deck-kit/skills/start-a-project/starter/` is the starter a user's agent
 * copies, written from `fixtures/counter-only` by `pnpm run fix:starter`. Its
 * code is the fixture's, linted there; the copy belongs to no workspace
 * project, so nothing installs the framework beside it.
 * `packages/plugin/test/dirname-deck/vendor*` holds dependency stand-ins, CommonJS
 * and ES modules, written the way untyped published packages are. No tsconfig
 * includes them, so the `.cjs` files fail with "not found by the project
 * service"; the `.js` files fail `no-undef` on the CommonJS globals; and one
 * is a deliberate syntax error. `.probe-*` there are the throwaway decks the
 * pack test writes beside them while it runs.
 * `scratch/` holds a contributor's throwaway files. Git ignores it, so lint
 * skips it too: `pnpm run check` covers only what the repository tracks.
 * `.nx/` is Nx's workspace data (see `nx.json`), and its task cache of build
 * output copies when one is configured there; git ignores it like `scratch/`.
 */
import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import tsdoc from "eslint-plugin-tsdoc";
import tseslint from "typescript-eslint";

export default defineConfig(
  globalIgnores(["**/dist/", "**/types/", "**/temp/", "docs/api/", "experiments/", "scenarios/*/change/", "scenarios/*/results/code/", "deck-kit/examples/", "deck-kit/skills/start-a-project/starter/", "scripts/deck-kit/examples/", "packages/plugin/test/dirname-deck/vendor*/", "packages/plugin/test/dirname-deck/.probe-*/", "scratch/", ".nx/"]),
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: { tsdoc },
    rules: {
      "tsdoc/syntax": "error",
      // Recognize directly constructed file URLs without flagging web paths or stack-frame text.
      "no-restricted-syntax": [
        "error",
        {
          selector: "MemberExpression:matches([computed=false][property.name='pathname'], [property.value='pathname'])[object.type='NewExpression'][object.callee.name='URL']:not([object.arguments.0.value=/^(?!file:)[a-z][a-z0-9+.-]+:/i])[object.arguments.1.object.type='MetaProperty'][object.arguments.1.property.name='url']",
          message: "Use fileURLToPath to convert a module-relative file URL to a filesystem path.",
        },
        {
          selector: "MemberExpression:matches([computed=false][property.name='pathname'], [property.value='pathname'])[object.type='CallExpression'][object.callee.name='pathToFileURL']",
          message: "Keep the original filesystem path or use fileURLToPath to convert the file URL.",
        },
      ],
    },
  },
  {
    files: ["**/*.js"],
    extends: [tseslint.configs.disableTypeChecked],
  },
);
