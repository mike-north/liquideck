/**
 * A prospective whole-deck reader has its own frozen, reader-only plugin.
 * The subject's full deck-kit remains unchanged. Only the accepted role,
 * stripped questions and their hashes enter this context; grader evidence
 * is neither copied into it nor granted as reader material.
 */
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { isRecord } from "../fixtures/scenario.ts";
import { WHOLE_DECK_READER_SETTINGS } from "./reader-context.ts";
import type { ReaderScope } from "./reader-context.ts";
import type { WholeDeckScenario } from "./scenario.ts";
import { readInstruments, readingPrompt } from "./whole-deck.ts";
import { WHOLE_DECK_CONTRACT } from "./whole-deck-protocol.ts";

/** Only the preparation paths needed to freeze or verify reader material. */
interface ReaderPaths {
  /** Root containing the reader-only plugin and input receipt. */
  readonly reader: string;
  /** Subject plugin whose manifest supplies the existing plugin identity. */
  readonly deckKit: string;
  /** Absolute path of the study project exposed through approved material roots. */
  readonly project: string;
}

/** Only these two plugin files can contribute automatic reader instructions. */
const READER_FILES = [".claude-plugin/plugin.json", "agents/reader.md"] as const;

/** Pin exact bytes without retaining credentials or configuration from another session. */
function digest(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

/** Exact lexical material roots; these become prompt and permission configuration, not an OS seal. */
export function readerMaterials(project: string): readonly string[] {
  return [`${project}/src/**`, `${project}/test/**`, `${project}/node_modules/@liquideck/*/dist/*.d.ts`];
}

/** Create the separately frozen context during preparation, before a subject or reader exists. */
export async function freezeWholeDeckReader(paths: ReaderPaths, scenario: WholeDeckScenario): Promise<ReaderScope> {
  if (scenario.study === undefined) throw new Error("A prospective whole-deck study contract is required for its reader context.");
  const instruments = await readInstruments(scenario);
  const pluginDir = join(paths.reader, "plugin");
  await mkdir(join(pluginDir, ".claude-plugin"), { recursive: true });
  await mkdir(join(pluginDir, "agents"), { recursive: true });
  const manifest = await readFile(join(paths.deckKit, ".claude-plugin", "plugin.json"));
  const role = await readFile(join(scenario.dir, scenario.study.metadata.reader));
  const content = [manifest, role];
  const files: Record<string, string> = {};
  for (const [index, path] of READER_FILES.entries()) {
    const bytes = content[index];
    if (bytes === undefined) throw new Error("Missing reader context resource.");
    await writeFile(join(pluginDir, path), bytes);
    files[path] = digest(bytes);
  }
  const input = `${JSON.stringify({ contract: WHOLE_DECK_CONTRACT, project: paths.project, material: readerMaterials(paths.project), settings: WHOLE_DECK_READER_SETTINGS, environment: { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" }, questions: instruments.questions, prompt: `Read only the study project at this absolute path: ${paths.project}. Use absolute target paths for every read.\n\n${readingPrompt(instruments.questions)}`, files }, null, 2)}\n`;
  await writeFile(join(paths.reader, "input.json"), input);
  return { project: paths.project, pluginDir, contextSha256: digest(input) };
}

/** Enumerate regular context files without following a substituted link outside the frozen context. */
async function contextFiles(dir: string, prefix = ""): Promise<string[]> {
  const found: string[] = [];
  for (const name of (await readdir(join(dir, prefix))).sort()) {
    const path = prefix === "" ? name : `${prefix}/${name}`;
    const info = await lstat(join(dir, path));
    if (info.isDirectory()) found.push(...await contextFiles(dir, path));
    else if (info.isFile()) found.push(path);
    else throw new Error("The frozen reader context cannot contain links or special files.");
  }
  return found;
}

/** Verify the preparation receipt and every automatic instruction before a reader can be launched. */
export async function verifyWholeDeckReader(paths: ReaderPaths, scope: ReaderScope, prompt: string): Promise<void> {
  if (scope.project !== paths.project || scope.pluginDir !== join(paths.reader, "plugin")) throw new Error("The frozen reader scope does not name this run.");
  const input = await readFile(join(paths.reader, "input.json"));
  if (digest(input) !== scope.contextSha256) throw new Error("The frozen reader input manifest changed after preparation.");
  const raw: unknown = JSON.parse(input.toString("utf8"));
  if (!isRecord(raw) || raw["contract"] !== WHOLE_DECK_CONTRACT || raw["project"] !== paths.project || !isDeepStrictEqual(raw["material"], readerMaterials(paths.project)) || !isDeepStrictEqual(raw["settings"], WHOLE_DECK_READER_SETTINGS) || !isDeepStrictEqual(raw["environment"], { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" }) || !isRecord(raw["files"])) throw new Error("The frozen reader input manifest has an unknown material contract.");
  if (raw["prompt"] !== prompt) throw new Error("The frozen reader prompt does not match the prepared question/material input.");
  const files = raw["files"];
  if (!isDeepStrictEqual(Object.keys(files).sort(), [...READER_FILES].sort()) || !isDeepStrictEqual((await contextFiles(scope.pluginDir)).sort(), [...READER_FILES].sort())) throw new Error("The frozen reader plugin must contain only its manifest and approved role.");
  for (const path of READER_FILES) {
    if (digest(await readFile(join(scope.pluginDir, path))) !== files[path]) throw new Error(`The frozen reader resource changed: ${path}.`);
  }
}
