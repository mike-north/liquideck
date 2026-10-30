/**
 * Experiment 05: generate a `.streamDeckProfile` from an exported template.
 *
 * Format as VERIFIED from a real export (Stream Deck app 7.6.0.23012, Stream Deck + XL, macOS):
 *   package.json                                  AppVersion, DeviceModel, FormatVersion 1,
 *                                                 OSType/OSVersion, RequiredPlugins[]
 *   Profiles/<PROFILE-UUID>.sdProfile/manifest.json
 *       Device.{Model "20GBX9901", UUID}, Name, Version "3.0",
 *       Pages.{Current (all-zero uuid), Default <page-uuid>, Pages[<page-uuid>...]}
 *   Profiles/<PROFILE-UUID>.sdProfile/Profiles/<PAGE-UUID>/manifest.json   (+ empty Images/)
 *       Controllers[{Type:"Keypad"|"Encoder", Actions:{"col,row": entry} | null}], Icon, Name
 *   Folder names are UPPER-case UUIDs; the same ids appear lower-case inside manifests.
 *   An action entry: ActionID (lower-case uuid, unique per placement), LinkedTitle, Name,
 *   Plugin{Name,UUID,Version}, Resources, Settings, State, States[], UUID.
 *   The "Default" page is a separate, empty page (both controllers `Actions: null`); the
 *   actions live on the page listed in `Pages.Pages`.
 *
 * Design principle: we never author action entries from scratch. The template profile is
 * exported from the Stream Deck app with one example of each action we want to place
 * (our slot action on a key, our slot action on a dial, and one built-in action). The
 * generator clones those example entries verbatim and only changes WHERE they sit. The only
 * format knowledge hard-coded here is:
 *   1. how to find the profile and page manifests (by walking for `manifest.json`),
 *   2. which object in a page manifest is the position→action map (keys shaped `\d+,\d+`),
 *   3. which field in an action entry carries its UUID (`UUID`) and per-placement id (`ActionID`),
 *   4. which folders are named by profile/page ids (for giving the output fresh ids).
 * `package.json` is copied untouched: its RequiredPlugins already lists every plugin the
 * template uses, and the layout only re-places those same actions.
 *
 * Run with Node 24 (type stripping is on by default):
 *   node generate-profile.ts --template <unzipped-dir> --out <file.streamDeckProfile> \
 *        --name "Exp05 generated" [--layout layout.json] [--keep-ids]
 *
 * Zipping shells out to macOS's `/usr/bin/zip`; this is throwaway lab code.
 */

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";

/** UUID of our probe action (see plugin/com.liquideck.exp05-slot.sdPlugin/manifest.json). */
export const SLOT_ACTION_UUID = "com.liquideck.exp05-slot.slot";

/** Stream Deck + XL geometry as the brief states it: 9 columns x 4 rows of keys, 6 dials. */
export const XL = { columns: 9, rows: 4, dials: 6 } as const;

/**
 * A placement request: which action UUID (as it appears in the template) goes on which
 * controller positions. Positions are `[column, row]`; dials use row 0.
 */
export type Layout = {
	/** Key positions that receive the slot action. */
	slotKeys: Array<[number, number]>;
	/** Dial indices (0-5) that receive the slot action. */
	slotDials: number[];
	/** The built-in action to place: its UUID in the template, and the key positions for it. */
	builtin: { uuid: string; keys: Array<[number, number]> };
};

/**
 * Default pattern: a recognisable shape so camera verification is unambiguous.
 * Slot keys: all four corners plus a vertical bar down column 4 (the centre column).
 * Slot dials: 0, 2 and 5 (asymmetric so a mirrored strip would be obvious).
 * Built-in action: key (1,1), i.e. second column, second row.
 */
export const DEFAULT_LAYOUT: Layout = {
	slotKeys: [
		[0, 0], [8, 0], [0, 3], [8, 3],
		[4, 0], [4, 1], [4, 2], [4, 3],
	],
	slotDials: [0, 2, 5],
	builtin: { uuid: "com.elgato.streamdeck.system.website", keys: [[1, 1]] },
};

type Json = Record<string, unknown>;

/** A page manifest's position→action map, together with where it lives so we can write it back. */
type PositionMap = {
	/** Manifest file holding this map. */
	file: string;
	/** Dotted path within the manifest JSON to the map object (for diagnostics). */
	path: string;
	/** Controller the map belongs to when the format distinguishes them; `undefined` when it does not. */
	controller?: string;
	/** The live object; mutating it mutates the parsed manifest. */
	map: Record<string, Json>;
};

const POSITION_KEY = /^\d+,\d+$/;
/** A directory named by a UUID: the profile folder (`<uuid>.sdProfile`) or a page folder (`<uuid>`). */
const UUID_DIR = /^([0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12})(\.sdProfile)?$/;

/** All `manifest.json` files under `root`, shallowest first. The shallowest is the profile's own. */
export function findManifests(root: string): string[] {
	const out: string[] = [];
	const walk = (dir: string): void => {
		for (const name of readdirSync(dir)) {
			const p = join(dir, name);
			if (statSync(p).isDirectory()) walk(p);
			else if (name === "manifest.json") out.push(p);
		}
	};
	walk(root);
	return out.sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
}

function readJson(file: string): Json {
	return JSON.parse(readFileSync(file, "utf8")) as Json;
}

function writeJson(file: string, value: unknown): void {
	writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
}

/**
 * Finds every object whose keys look like positions (`"c,r"`) inside a parsed manifest.
 * If an enclosing object has a `Type` field (e.g. `{ Type: "Keypad", Actions: {...} }`) that is
 * recorded as the controller. Format-agnostic on purpose: this is the piece most likely to need
 * adjusting once a real export is in hand.
 */
function findPositionMaps(file: string, node: unknown, path = "", controller?: string, acc: PositionMap[] = []): PositionMap[] {
	if (Array.isArray(node)) {
		node.forEach((child, i) => findPositionMaps(file, child, `${path}[${i}]`, controller, acc));
		return acc;
	}
	if (node === null || typeof node !== "object") return acc;
	const obj = node as Json;
	const keys = Object.keys(obj);
	if (keys.length > 0 && keys.every((k) => POSITION_KEY.test(k))) {
		acc.push({ file, path, controller, map: obj as Record<string, Json> });
		return acc;
	}
	const ctrl = typeof obj.Type === "string" ? (obj.Type as string) : controller;
	for (const k of keys) findPositionMaps(file, obj[k], path ? `${path}.${k}` : k, ctrl, acc);
	return acc;
}

/** Deep clone via JSON; action entries are plain data. */
function clone<T>(v: T): T {
	return JSON.parse(JSON.stringify(v)) as T;
}

/**
 * Collects one prototype action entry per `controller:UUID` from the template's pages. When
 * the format does not label controllers the map is treated as Keypad.
 */
function collectPrototypes(maps: PositionMap[]): Map<string, Json> {
	const protos = new Map<string, Json>();
	for (const pm of maps) {
		for (const entry of Object.values(pm.map)) {
			const uuid = entry?.UUID;
			if (typeof uuid !== "string") continue;
			const key = `${pm.controller ?? "Keypad"}:${uuid}`;
			if (!protos.has(key)) protos.set(key, clone(entry));
		}
	}
	return protos;
}

/**
 * Replaces the template's `Name` with ours and, unless `keepIds`, gives the profile and each
 * page a fresh UUID so importing does not collide with the still-installed template. Renames
 * every directory named `<UUID>.sdProfile` (the profile) or bare `<UUID>` (a page) and rewrites
 * the same id wherever it appears in any manifest. Folder names are upper-case and manifest
 * strings lower-case in real exports, so both spellings are rewritten, each in its own case.
 */
function renameProfile(root: string, name: string, keepIds: boolean): void {
	const manifests = findManifests(root);
	const top = readJson(manifests[0]!);
	if ("Name" in top) top.Name = name;
	writeJson(manifests[0]!, top);
	if (keepIds) return;

	const uuidDirs: string[] = [];
	const walk = (dir: string): void => {
		for (const n of readdirSync(dir)) {
			const p = join(dir, n);
			if (!statSync(p).isDirectory()) continue;
			walk(p);
			if (UUID_DIR.test(n)) uuidDirs.push(p);
		}
	};
	walk(root);
	// Deepest first so parent renames do not invalidate child paths.
	uuidDirs.sort((a, b) => b.split("/").length - a.split("/").length);
	const renames = new Map<string, string>();
	for (const dir of uuidDirs) {
		const [, oldId, suffix] = UUID_DIR.exec(basename(dir))!;
		const newId = randomUUID().toUpperCase();
		renames.set(oldId!, newId);
		renameSync(dir, join(dirname(dir), `${newId}${suffix ?? ""}`));
	}
	for (const file of findManifests(root)) {
		let text = readFileSync(file, "utf8");
		for (const [oldId, newId] of renames) {
			text = text.split(oldId.toUpperCase()).join(newId.toUpperCase());
			text = text.split(oldId.toLowerCase()).join(newId.toLowerCase());
		}
		writeFileSync(file, text);
	}
	console.log(`renamed ${renames.size} profile/page id(s): ${[...renames.entries()].map(([a, b]) => `${a}→${b}`).join(", ") || "none found"}`);
}

/** Builds the output tree from the template and applies the layout. */
export function generate(opts: { template: string; out: string; name: string; layout: Layout; keepIds: boolean }): void {
	const work = resolve(dirname(opts.out), `.${basename(opts.out)}.work`);
	rmSync(work, { recursive: true, force: true });
	mkdirSync(work, { recursive: true });
	cpSync(opts.template, work, { recursive: true });

	const manifests = findManifests(work);
	if (manifests.length < 2) throw new Error(`expected a top-level manifest plus page manifest(s) under ${opts.template}; found ${manifests.length}`);
	const pageManifests = manifests.slice(1);
	console.log(`top-level manifest: ${relative(work, manifests[0]!)}`);
	console.log(`page manifests: ${pageManifests.map((m) => relative(work, m)).join(", ")}`);

	const parsed = new Map(pageManifests.map((f) => [f, readJson(f)] as const));
	const maps: PositionMap[] = [];
	for (const [f, json] of parsed) maps.push(...findPositionMaps(f, json));
	if (maps.length === 0) throw new Error("no position maps (objects keyed like \"0,0\") found in any page manifest");
	for (const pm of maps) console.log(`position map: ${relative(work, pm.file)} at ${pm.path || "<root>"} controller=${pm.controller ?? "?"} entries=${Object.keys(pm.map).length}`);

	const protos = collectPrototypes(maps);
	console.log(`prototypes: ${[...protos.keys()].join(", ")}`);
	const need = (ctrl: string, uuid: string): Json => {
		const p = protos.get(`${ctrl}:${uuid}`);
		if (!p) throw new Error(`template has no ${ctrl} example of ${uuid}; place one in the template before exporting`);
		const entry = clone(p);
		// Every placement has its own ActionID in real exports (lower-case uuid); reusing one is the likeliest way to confuse the import.
		if ("ActionID" in entry) entry.ActionID = randomUUID().toLowerCase();
		return entry;
	};

	// Only the first page with actions is laid out; the template is expected to have exactly one
	// (the export's separate empty "Default" page has `Actions: null` and yields no map).
	const keyMap = maps.find((m) => (m.controller ?? "Keypad") === "Keypad");
	const dialMap = maps.find((m) => m.controller === "Encoder");
	if (!keyMap) throw new Error("no Keypad position map found");
	for (const k of Object.keys(keyMap.map)) delete keyMap.map[k];
	for (const [c, r] of opts.layout.slotKeys) keyMap.map[`${c},${r}`] = need("Keypad", SLOT_ACTION_UUID);
	for (const [c, r] of opts.layout.builtin.keys) keyMap.map[`${c},${r}`] = need("Keypad", opts.layout.builtin.uuid);
	if (opts.layout.slotDials.length > 0) {
		if (!dialMap) throw new Error("layout places dials but the template has no Encoder position map; adapt findPositionMaps");
		for (const k of Object.keys(dialMap.map)) delete dialMap.map[k];
		for (const d of opts.layout.slotDials) dialMap.map[`${d},0`] = need("Encoder", SLOT_ACTION_UUID);
	}
	for (const [f, json] of parsed) writeJson(f, json);

	renameProfile(work, opts.name, opts.keepIds);

	rmSync(opts.out, { force: true });
	const zip = spawnSync("/usr/bin/zip", ["-r", "-X", resolve(opts.out), "."], { cwd: work, encoding: "utf8" });
	if (zip.status !== 0) throw new Error(`zip failed: ${zip.stderr}`);
	rmSync(work, { recursive: true, force: true });
	console.log(`wrote ${opts.out}`);
}

function main(): void {
	const { values } = parseArgs({
		options: {
			template: { type: "string" },
			out: { type: "string" },
			name: { type: "string", default: "Exp05 generated" },
			layout: { type: "string" },
			"keep-ids": { type: "boolean", default: false },
		},
	});
	if (!values.template || !values.out) {
		console.error("usage: node generate-profile.ts --template <unzipped-dir> --out <file.streamDeckProfile> [--name N] [--layout layout.json] [--keep-ids]");
		process.exit(2);
	}
	if (!existsSync(values.template)) throw new Error(`template not found: ${values.template}`);
	const layout: Layout = values.layout ? (JSON.parse(readFileSync(values.layout, "utf8")) as Layout) : DEFAULT_LAYOUT;
	for (const [c, r] of [...layout.slotKeys, ...layout.builtin.keys]) {
		if (c < 0 || c >= XL.columns || r < 0 || r >= XL.rows) throw new Error(`key (${c},${r}) is outside the XL's ${XL.columns}x${XL.rows} grid`);
	}
	for (const d of layout.slotDials) if (d < 0 || d >= XL.dials) throw new Error(`dial ${d} is outside 0..${XL.dials - 1}`);
	generate({ template: values.template, out: values.out, name: values.name!, layout, keepIds: values["keep-ids"]! });
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) main();
