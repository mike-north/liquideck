/**
 * Maintained Markdown has an explicit, mechanical check/fix boundary.
 *
 * Real package scripts run in throwaway synthetic checkouts. These tests protect
 * observable refusal, read-only checking, stable fixes and teaching content;
 * they do not prescribe the formatter configuration's spelling. Historical,
 * generated and reader records remain outside the selected maintained tree.
 */
import { spawnSync } from "node:child_process";
import { accessSync, constants, cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

/** The repository owns the commands; each test directory owns its input bytes. */
const ROOT = join(import.meta.dirname, "../..");

/** Synthetic checkouts live under the OS temp directory and are removed after each test. */
const created: string[] = [];
function scratchDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  created.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of created.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * Each test spawns the real formatter or package scripts one or more times.
 * Slow CI runners need far more than Vitest's 5s default; the global timeout stays unchanged.
 */
const SUBPROCESS_TIMEOUT_MS = 30_000;

/** Current maintained scope, used as fixture data rather than implementation selection. */
const MAINTAINED = [
  "README.md", "deck-kit/README.md", "deck-kit/agents/curator.md", "deck-kit/agents/designer.md",
  "deck-kit/examples/README.md", "deck-kit/integrations/README.md", "deck-kit/integrations/omnifocus.md",
  "deck-kit/skills/arc/SKILL.md", "deck-kit/skills/before-any-code/SKILL.md", "deck-kit/skills/build-a-key/SKILL.md",
  "deck-kit/skills/draw-a-key/SKILL.md", "deck-kit/skills/research-before-proposing/SKILL.md",
  "deck-kit/skills/start-a-project/SKILL.md", "deck-kit/skills/tell-the-user/SKILL.md", "deck-kit/skills/the-model/SKILL.md",
  "docs/api-review.md", "docs/date-parsing.md", "docs/fixtures.md", "docs/legibility-phase.md", "docs/process.md",
  "docs/research/live-reload.md", "examples/sample-deck/README.md",
] as const;

/** Issue examples and independent maintained paths must all reject formatting drift. */
const DRIFT_PATHS = [
  "deck-kit/integrations/omnifocus.md", "deck-kit/skills/build-a-key/SKILL.md", "docs/legibility-phase.md",
  "docs/process.md", "deck-kit/skills/the-model/SKILL.md", "README.md",
] as const;

/** Synthetic lookalikes only: these tests never open actual study artifacts. */
const EXCLUDED = [
  "scenarios/whole-deck/README.md", "scenarios/whole-deck/grading/reader.md", "scenarios/whole-deck/results/example.md",
  "findings/history.md", "experiments/evidence/example.md", "docs/api/generated.md", "docs/research/history.md",
  "packages/core/etc/core.api.md", "packages/core/dist/generated.md", "node_modules/example/README.md", "scratch/history.md",
  ".claude/agents/owner.md", ".changeset/history.md", "AGENTS.md", "BRIEF.md", "LAB.md", "LAB-PROTOCOL.md",
  "deck-kit/agents/reader.md", "deck-kit/skills/start-a-project/starter/README.md", "fixtures/counter-only/README.md",
  "deck-kit/history/record.md", "deck-kit/results/record.md", "deck-kit/frozen/record.md", "deck-kit/evidence/record.md",
  "deck-kit/frozen-study-032/record.md",
];

/** Hand-authored inputs and intended outputs; embedded examples are never executed. */
function fixture(name: string): string {
  return readFileSync(join(import.meta.dirname, "fixtures", name), "utf8");
}

/** Recognize only the JSON object shape needed to obtain commands safely. */
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Read real commands so tests survive a change of native invocation shape. */
function commands(): Record<string, string> {
  const manifest: unknown = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  if (!record(manifest) || !record(manifest["scripts"])) {
    throw new Error("Workspace package must declare scripts");
  }
  const entries = Object.entries(manifest["scripts"]);
  if (!entries.every((entry): entry is [string, string] => typeof entry[1] === "string")) {
    throw new Error("Workspace scripts must be commands");
  }
  return Object.fromEntries(entries);
}

/** Write only beneath a newly created synthetic checkout. */
function put(root: string, path: string, content: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

/** Give direct CLI commands all maintained paths without unmatched-pattern errors. */
function workspace(omit: readonly string[] = []): string {
  const root = scratchDir("md-format-");
  for (const path of MAINTAINED) {
    if (!omit.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))) {
      put(root, path, fixture("canonical.md"));
    }
  }
  for (const file of [".prettierrc.json", ".prettierignore"]) {
    cpSync(join(ROOT, file), join(root, file));
  }
  return root;
}

/** Read named fixture inputs without following unrelated directories. */
function contents(root: string, paths: readonly string[]): Record<string, string> {
  return Object.fromEntries(paths.map((path) => [path, readFileSync(join(root, path), "utf8")]));
}

/**
 * Directory holding the pnpm the test process itself can reach.
 *
 * The check scripts invoke `pnpm` under a deliberately stripped PATH. pnpm's
 * location varies (a nodenv bin beside node locally, a setup-action directory
 * in CI), so it is resolved from the inherited PATH and only that one
 * directory is added, not the inherited PATH as a whole.
 */
function pnpmDirectory(): string {
  for (const dir of (process.env["PATH"] ?? "").split(":")) {
    try {
      accessSync(join(dir, "pnpm"), constants.X_OK);
      return dir;
    } catch {
      // Not in this directory; keep looking.
    }
  }
  throw new Error("pnpm must be reachable on the test process PATH");
}

/** Native commands use an isolated home and temporary directory in the fixture. */
function run(root: string, name: string, script = commands()[name]) {
  if (script === undefined) {
    throw new Error(`Missing script ${name}: setup failure is not formatting RED`);
  }
  const env = {
    PATH: `${join(ROOT, "node_modules/.bin")}:${dirname(process.execPath)}:${pnpmDirectory()}:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin`,
    HOME: root,
    TMPDIR: root,
    VITEST_MAX_WORKERS: "1",
  };
  const started = Date.now();
  const result = spawnSync("/bin/sh", ["-c", script], {
    cwd: root,
    encoding: "utf8",
    env,
  });
  const receipt = join(root, `${name.replaceAll(":", "-")}-${String(started)}`);
  writeFileSync(`${receipt}.log`, `${result.stdout}\n${result.stderr}`);
  writeFileSync(`${receipt}.json`, `${JSON.stringify({ argv: ["/bin/sh", "-c", script], cwd: root, env, started, elapsedMs: Date.now() - started, status: result.status, signal: result.signal }, null, 2)}\n`);
  expect(result.error).toBeUndefined();
  expect(result.signal).toBeNull();
  return { status: result.status, output: `${result.stdout}\n${result.stderr}` };
}

describe("maintained Markdown formatting", () => {
  it("accepts canonical maintained inputs without writing", () => {
    const root = workspace();
    const before = contents(root, MAINTAINED);
    expect(run(root, "check:md-format").status).toBe(0);
    expect(contents(root, MAINTAINED)).toEqual(before);
  }, SUBPROCESS_TIMEOUT_MS);

  describe.each(["list", "table"])("%s normalization", (name) => {
    it.each(DRIFT_PATHS)("rejects drift read-only at %s, fixes explicitly and stays fixed", (path) => {
      const root = workspace();
      const before = fixture(`${name}.before.md`);
      const after = fixture(`${name}.after.md`);
      put(root, path, before);
      const checked = run(root, "check:md-format");
      expect(checked.status).toBe(1);
      expect(checked.output).toContain(path);
      expect(readFileSync(join(root, path), "utf8")).toBe(before);
      expect(run(root, "fix:md-format").status).toBe(0);
      expect(readFileSync(join(root, path), "utf8")).toBe(after);
      expect(run(root, "check:md-format").status).toBe(0);
      expect(run(root, "fix:md-format").status).toBe(0);
      expect(readFileSync(join(root, path), "utf8")).toBe(after);
    }, SUBPROCESS_TIMEOUT_MS);
  });

  it("keeps authored prose lines, frontmatter values, fenced source, links and quoted commands", () => {
    const root = workspace();
    const path = "deck-kit/skills/build-a-key/SKILL.md";
    const frontmatter = fixture("frontmatter-values.md");
    const protectedText = fixture("protected-teaching.fragment.md");
    const before = frontmatter + fixture("protected-teaching.before.md");
    put(root, path, before);
    put(root, "docs/process.md", fixture("preserved-prose.md"));
    expect(run(root, "check:md-format").status).toBe(1);
    expect(readFileSync(join(root, path), "utf8")).toBe(before);
    expect(run(root, "fix:md-format").status).toBe(0);
    const fixed = readFileSync(join(root, path), "utf8");
    expect(fixed.startsWith(frontmatter)).toBe(true);
    expect(fixed).toContain(protectedText);
    expect(fixed).not.toBe(before);
    expect(readFileSync(join(root, "docs/process.md"), "utf8")).toBe(fixture("preserved-prose.md"));
    expect(run(root, "check:md-format").status).toBe(0);
    expect(run(root, "fix:md-format").status).toBe(0);
    expect(readFileSync(join(root, path), "utf8")).toBe(fixed);
  }, SUBPROCESS_TIMEOUT_MS);

  it("excludes historical, generated, reader and owner records and non-Markdown source", () => {
    const root = workspace();
    for (const path of EXCLUDED) {
      put(root, path, fixture("table.before.md"));
    }
    const other = { "docs/example.ts": "const value={a:1};\n", "docs/example.json": '{"a":1}\n', "docs/example.yaml": "a:    1\n" };
    for (const [path, value] of Object.entries(other)) {
      put(root, path, value);
    }
    const paths = [...MAINTAINED, ...EXCLUDED, ...Object.keys(other)];
    const before = contents(root, paths);
    expect(run(root, "check:md-format").status).toBe(0);
    expect(contents(root, paths)).toEqual(before);
    expect(run(root, "fix:md-format").status).toBe(0);
    expect(contents(root, paths)).toEqual(before);
  }, SUBPROCESS_TIMEOUT_MS);

  it.each(["invalid-frontmatter", "unfinished-link"])("preserves %s as author text rather than inventing repairs", (name) => {
    const root = workspace();
    const path = "docs/process.md";
    const before = fixture(`${name}.md`);
    put(root, path, before);
    // Embedded-language formatting is off: this is a style check, not YAML
    // validation or link validation. Passing never certifies author meaning.
    expect(run(root, "check:md-format").status).toBe(0);
    expect(readFileSync(join(root, path), "utf8")).toBe(before);
    expect(run(root, "fix:md-format").status).toBe(0);
    expect(readFileSync(join(root, path), "utf8")).toBe(before);
  }, SUBPROCESS_TIMEOUT_MS);

  it("checks an EOF-spanning fence read-only and preserves its source when spelling out the EOF boundary", () => {
    const root = workspace();
    const path = "docs/process.md";
    const before = fixture("unclosed-fence.md");
    put(root, path, before);
    expect(run(root, "check:md-format").status).toBe(1);
    expect(readFileSync(join(root, path), "utf8")).toBe(before);
    expect(run(root, "fix:md-format").status).toBe(0);
    // An open Markdown fence already extends to EOF. Its complete source
    // stays byte-identical; an explicit closing fence changes no code body.
    expect(readFileSync(join(root, path), "utf8")).toBe(`${before}\`\`\`\n`);
    expect(run(root, "check:md-format").status).toBe(0);
  }, SUBPROCESS_TIMEOUT_MS);

  it.each(["glob-file", "directory", "literal-file"])("never rewrites an out-of-selection target through a %s symlink", (kind) => {
    const relativeLink = kind === "glob-file" ? "docs/date-parsing.md" : kind === "directory" ? "deck-kit/integrations" : "README.md";
    const root = workspace([relativeLink]);
    const outside = scratchDir("md-format-outside-");
    const target = join(outside, kind === "directory" ? "omnifocus.md" : "outside.md");
    const destination = kind === "directory" ? outside : target;
    const before = fixture("table.before.md");
    writeFileSync(target, before);
    symlinkSync(destination, join(root, relativeLink), kind === "directory" ? "dir" : "file");
    for (const command of ["check:md-format", "fix:md-format"]) {
      const result = run(root, command);
      // Native glob expansion skips links; explicit file arguments refuse
      // them. Both paths retain the selected-files boundary without a wrapper.
      expect(result.status).toBe(kind === "literal-file" ? 2 : 0);
      if (kind === "literal-file") {
        expect(result.output).toContain(relativeLink);
      }
      expect(readFileSync(target, "utf8")).toBe(before);
      expect(lstatSync(join(root, relativeLink)).isSymbolicLink()).toBe(true);
      expect(readlinkSync(join(root, relativeLink))).toBe(destination);
    }
  }, SUBPROCESS_TIMEOUT_MS);

  it("rejects drift through the actual top-level check and workspace aggregation commands", () => {
    const root = workspace();
    const actual = commands();
    // Unrelated gates are successful stand-ins in this synthetic checkout.
    // Keep the real aggregators and formatter command so the reported drift
    // proves wiring. The gate can record an empty build for this fixture.
    const retained = new Set(["check", "check:workspace", "check:md-format", "fix:md-format"]);
    const scripts = Object.fromEntries(Object.entries(actual).map(([name, command]) => [name, retained.has(name) ? command : 'node -e ""']));
    put(root, "package.json", `${JSON.stringify({ name: "markdown-format-fixture", private: true, type: "module", scripts }, null, 2)}\n`);
    cpSync(join(ROOT, "scripts/vitest"), join(root, "scripts/vitest"), { recursive: true });
    mkdirSync(join(root, "packages"));
    put(root, "docs/process.md", fixture("table.before.md"));
    const before = readFileSync(join(root, "docs/process.md"), "utf8");
    const rejected = run(root, "check");
    expect(rejected.status).toBe(1);
    expect(rejected.output).toContain("docs/process.md");
    expect(readFileSync(join(root, "docs/process.md"), "utf8")).toBe(before);
    expect(run(root, "fix:md-format").status).toBe(0);
    expect(run(root, "check:workspace").status).toBe(0);
  }, SUBPROCESS_TIMEOUT_MS);
});
