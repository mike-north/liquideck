/**
 * dependency-cruiser rules for the workspace.
 *
 * These encode the three dependency rules from BRIEF.md so CI, not convention,
 * keeps the package graph honest:
 *
 * 1. Runtime code is test-free. Nothing under a package's `src/` may import
 *    test code (`test/` directories, Vitest) or `@liquideck/testing`. The
 *    sample user projects under `examples/` and the fixture user projects
 *    under `fixtures/` follow the same rule.
 * 2. The simulator is runtime. When a `simulator` package exists it must never
 *    depend on `@liquideck/testing`, even from its own tests.
 * 3. The Elgato SDK appears only in `plugin`.
 *
 * Two keep the hosts apart: `stream-deck-app`, which the plugin and the
 * simulator share, uses no Node built-in, so the simulator's page can bundle
 * it; and the plugin and the simulator never depend on each other.
 *
 * Two more keep the user's secret store where it belongs. The test library
 * never imports it, so the recording test deck cannot read live secrets; and the simulator's browser page never imports it, since
 * the store reads files and the page reaches it through the dev server.
 *
 * One keeps an eval run's code out of the process that scores it. Loading a
 * deck in process (`scripts/fixtures/load-deck.ts`) and the trusted runner
 * (`scripts/fixtures/trusted-runner.ts`) run a project's code with the
 * supervisor's files and environment, which is right only for code this
 * repository wrote; so nothing in `scripts/evals/` reaches them but its tests,
 * whose projects are their own, and the sealed child, which runs inside the
 * seal (see `scripts/evals/seal.ts`).
 *
 * The throwaway decks `pack-dirname.test.ts` writes while it runs
 * (`.probe-*`) are excluded: a concurrent crawl would find them half-written.
 *
 * Workspace packages are resolved through their pnpm symlinks to their real
 * paths, so `@liquideck/testing` matches `packages/testing/`.
 */

export default {
  forbidden: [
    {
      name: "runtime-is-test-free",
      comment: "Runtime code (packages/*/src) must not import test code: test directories or Vitest.",
      severity: "error",
      from: { path: "^(packages|examples|fixtures)/[^/]+/src/" },
      to: { path: ["^(packages|examples|fixtures)/[^/]+/test/", "node_modules/(vitest|@vitest)/"] },
    },
    {
      name: "runtime-never-depends-on-testing",
      comment: "Only @liquideck/testing itself contains the test library; no other package's runtime code may depend on it.",
      severity: "error",
      from: { path: "^(packages/(?!testing/)|examples/|fixtures/)[^/]+/src/" },
      to: { path: ["^packages/testing/", "(^|node_modules/)@liquideck/testing(/|$)"] },
    },
    {
      name: "simulator-is-runtime",
      comment: "The simulator is a viewer, not a test tool. It never depends on @liquideck/testing, not even from its tests.",
      severity: "error",
      from: { path: "^packages/simulator/" },
      to: { path: ["^packages/testing/", "(^|node_modules/)@liquideck/testing(/|$)"] },
    },
    {
      name: "elgato-sdk-only-in-plugin",
      comment: "The Elgato SDK appears only in the plugin package.",
      severity: "error",
      from: { pathNot: "^packages/plugin/" },
      to: { path: "(^|node_modules/)@elgato/" },
    },
    {
      name: "stream-deck-app-runs-anywhere",
      comment: "@liquideck/stream-deck-app runs in Node and in the simulator's browser page alike, so its runtime code imports no Node built-in.",
      severity: "error",
      from: { path: "^packages/stream-deck-app/src/" },
      to: { dependencyTypes: ["core"] },
    },
    {
      name: "plugin-and-simulator-apart",
      comment: "The plugin and the simulator share @liquideck/stream-deck-app and never depend on each other.",
      severity: "error",
      from: { path: "^packages/(plugin|simulator)/" },
      to: { path: ["^packages/(plugin|simulator)/", "(^|node_modules/)@liquideck/(plugin|simulator)(/|$)"], pathNot: "^packages/$1/" },
    },
    {
      name: "tests-read-the-user-secrets-only-by-name",
      comment: "The test library never imports the user's secret store; the recording test deck never reads live secrets.",
      severity: "error",
      from: { path: "^packages/testing/src/" },
      to: { path: ["^packages/secrets/", "(^|node_modules/)@liquideck/secrets(/|$)"] },
    },
    {
      name: "the-page-asks-the-dev-server-for-secrets",
      comment: "The simulator's browser page never imports the secret store, which reads files; it asks the dev server through dev-secrets.",
      severity: "error",
      from: { path: "^packages/simulator/src/page/" },
      to: { path: ["^packages/secrets/", "(^|node_modules/)@liquideck/secrets(/|$)"] },
    },
    {
      name: "the-eval-scorer-runs-a-run-only-sealed",
      comment: "Scoring an eval run never runs its code in process: only the sealed child loads a deck, and only tests use the trusted runner.",
      severity: "error",
      from: { path: "^scripts/evals/", pathNot: ["\\.test\\.ts$", "^scripts/evals/scoring-child\\.ts$"] },
      to: { path: "^scripts/fixtures/(load-deck|trusted-runner)\\.ts$" },
    },
    {
      name: "the-sealed-child-loads-and-nothing-more",
      comment: "The sealed child runs the run's deck and nothing of the trusted runner.",
      severity: "error",
      from: { path: "^scripts/evals/scoring-child\\.ts$" },
      to: { path: "^scripts/fixtures/trusted-runner\\.ts$" },
    },
    {
      name: "no-circular",
      severity: "error",
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    exclude: { path: ["^packages/[^/]+/(types|temp)/", "^temp/", "^packages/plugin/test/dirname-deck/\\.probe-"] },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.base.json" },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "default", "types"],
      extensions: [".ts", ".js", ".cjs"],
    },
    reporterOptions: { text: { highlightFocused: true } },
  },
};
