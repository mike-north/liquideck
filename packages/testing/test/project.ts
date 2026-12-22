/**
 * A temporary user project for the places tests, owned by the fixture from
 * the first write through the last use of its files.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/**
 * Keep a fresh project on disk until the test operation settles. Remove it
 * even when a file cannot be written or the operation fails.
 *
 * @param files - Each file's path relative to the project root, and its text.
 * @param use - The operation that needs the project root.
 * @returns The operation's result after the project is removed.
 * @internal
 */
export async function withProject<T>(files: Readonly<Record<string, string>>, use: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "liquideck-places-"));
  try {
    for (const [path, text] of Object.entries(files)) {
      const file = join(dir, path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, text);
    }
    return await use(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * A small deck in its places, written the way deck-kit's examples are: a
 * source with its action, the deck's UI state, the roles, the style, a key
 * that reads both and fires the action, the deck, and a test that imports
 * anything it likes.
 */
export const IN_PLACE: Readonly<Record<string, string>> = {
  "src/sources/tasks.ts": [
    'import { execFile } from "node:child_process";',
    'import { action, defineActions, defineSource } from "@liquideck/core";',
    "",
    'export const tasks = defineSource({ name: "tasks", cadenceMs: 30_000, shape: { count: "number" }, fetch: async () => ({ count: (await fetch("http://localhost")).status }) });',
    "export const { open } = defineActions({ open: action(async () => { execFile(\"open\", [\"omnifocus://\"]); }) });",
    "",
  ].join("\n"),
  "src/state/night.ts": ['import { state } from "@liquideck/core";', "", "export const night = state({ initial: false, on: { toggle: (on) => !on } });", ""].join("\n"),
  "src/roles.ts": ['import { defineRoles } from "@liquideck/core";', "", 'export const roles = defineRoles(["tasks"]);', ""].join("\n"),
  "src/style.ts": [
    'import { defineStyle } from "@liquideck/core";',
    'import { roles } from "./roles.js";',
    'import { night } from "./state/night.js";',
    "",
    "export const style = defineStyle(roles, { look: (view) => view.state(night), key: (tree) => tree });",
    "",
  ].join("\n"),
  "src/keys/tasks.tsx": [
    'import { Words, key, state } from "@liquideck/core";',
    'import type { Color } from "@liquideck/core";',
    'import { open, tasks } from "../sources/tasks.js";',
    'import { roles } from "../roles.js";',
    'import { night } from "../state/night.js";',
    "",
    "export function tasksKey(color: Color) {",
    "  const seen = state({ initial: 0, on: { see: (n) => n + 1 } });",
    "  return key({ read: (view) => ({ ...view.data(tasks), dark: view.state(night), seen: view.state(seen) }), role: roles.tasks, show: ({ value }) => <Words text={String(value?.count)} color={color} />, tap: open() });",
    "}",
    "",
  ].join("\n"),
  "src/deck.ts": [
    'import { STREAM_DECK_PLUS_XL, at, defineDeck, page } from "@liquideck/core";',
    'import { tasksKey } from "./keys/tasks.js";',
    'import { style } from "./style.js";',
    "",
    'export default defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [at(0, 0, tasksKey("#ffffff"))])], style });',
    "",
  ].join("\n"),
  "src/types.d.ts": 'declare module "some-client" { export const x: number; }\n',
  "test/tasks.test.tsx": [
    'import { execFile } from "node:child_process";',
    'import { defineActions, defineDeck, key, page, state } from "@liquideck/core";',
    'import deck from "../src/deck.js";',
    "",
    "void [execFile, defineActions, defineDeck, key, page, state, deck];",
    "",
  ].join("\n"),
};
