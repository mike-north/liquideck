# Working in this repository

`docs/process.md` has the commands; `BRIEF.md` has the rules. The `liquideck`
skill (`.claude/skills/liquideck/`) is the project map.

- The gate is `pnpm run check`. Run it before a pull request, and whenever a
  change touches anything shared.
- While iterating on a change confined to `packages/core/` or
  `packages/plugin/` (`src/` or `test/`), use the fast path:
  `pnpm run test:focused:core` or `pnpm run test:focused:plugin`. Core edits
  run both, since the plugin uses core. Extra arguments go to Vitest, such as
  a test file filter; `--project`, `--root` and `--config` are refused.
- The focused build runs API Extractor, so it fails when a public API no
  longer matches `etc/<name>.api.md`. When you change a public API on purpose,
  run `pnpm --filter <package> fix:api-report` and commit the report.
- Escalate to `pnpm run check` for any other edit, or one you cannot map with
  confidence: a `tsconfig*.json`, `api-extractor*.json`, `vitest.config.ts`,
  `eslint.config.ts`, `.dependency-cruiser.js`, `nx.json`, a `project.json`, a
  `package.json`, the lockfile or `pnpm-workspace.yaml`, an `etc/*.api.md`
  report, `scripts/`, another package, an example, a fixture or `deck-kit/`.
- New and uncommitted files count: Nx hashes the working tree, except what
  `.gitignore` hides, and the focused scripts refuse to run while a
  gitignored file sits under a built package's `src/`. A new file outside a
  pilot package's `src/` or `test/` means the full check.
- Do not set `LIQUIDECK_TEST_PREBUILT` by hand; the focused scripts set it.
  Do not run a focused run alongside `pnpm test` in the same worktree.
- If a cached build looks wrong, `pnpm exec nx reset` empties the cache.

See "Focused tests for core and the plugin (Nx pilot)" in `docs/process.md`.
