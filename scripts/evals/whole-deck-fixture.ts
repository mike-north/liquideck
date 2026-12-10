/**
 * A deliberately synthetic, no-model consumer fixture for the whole-deck
 * observer. Its public-runtime behavior is explicit below; it supplies no
 * captured expectations and is never used as a replacement study project.
 * Framework artifacts are copied into a system-temp consumer without an
 * install, account discovery, source fetch or action-body execution.
 */
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { isRecord } from "../fixtures/scenario.ts";
import { wholeDeckDeclaredReports, WHOLE_DECK_FAMILIES } from "./whole-deck-data.ts";
import { WHOLE_DECK_CONTRACT } from "./whole-deck-protocol.ts";
import { encodeValue } from "./wire.ts";

/** Dynamic fixture shapes combine variant records, keeping optional app fields optional. */
function shapeOf(values: readonly unknown[]): unknown {
  const first = values[0];
  if (first instanceof Date) return "date";
  if (typeof first === "string" || typeof first === "boolean") return typeof first;
  if (typeof first === "number") return Number.isInteger(first) ? "integer" : "number";
  if (Array.isArray(first)) {
    const rows: unknown[] = [];
    for (const value of values) {
      if (Array.isArray(value)) { const items: readonly unknown[] = value; rows.push(...items); }
    }
    return [shapeOf(rows)];
  }
  if (!isRecord(first)) throw new Error("Synthetic fixture needs a known field shape.");
  const records = values.filter(isRecord);
  const fields = [...new Set(records.flatMap(Object.keys))];
  return Object.fromEntries(fields.map((field) => [`${field}${records.every((record) => Object.hasOwn(record, field)) ? "" : "?"}`, shapeOf(records.flatMap((record) => Object.hasOwn(record, field) ? [record[field]] : []))]));
}
/** Fixture reports are ordinary authored Date/record literals, never observer-only tagged exports. */
function literal(value: unknown): string {
  if (value instanceof Date) return `new Date(${JSON.stringify(value.toISOString())})`;
  if (Array.isArray(value)) { const entries: readonly unknown[] = value; return `[${entries.map(literal).join(", ")}]`; }
  if (isRecord(value)) return `{ ${Object.entries(value).map(([key, item]) => `${JSON.stringify(key)}: ${literal(item)}`).join(", ")} }`;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean" || value === null) return JSON.stringify(value);
  throw new Error("Unsupported synthetic report literal.");
}

/** Generated consumer code names no observer API; all fetch/action bodies throw if accidentally executed. */
const DECK_SOURCE = `/** Synthetic behavior specified for the private observer rehearsal only. */
import { STREAM_DECK_PLUS_XL, action, at, container, defineActions, defineDeck, dial, key, page, state, stripLayer } from "@liquideck/core";
import { omnifocus, claude, calendar, audio, music, govee, settings } from "./sources.js";
/** A picture's words, paint and nested motion are data, never pixel captures. */
const words = (lines, color = "#ffffff", extra = {}) => ({ type: "g", ...extra, children: lines.map((line, i) => ({ type: "text", x: 10, y: 24 + i * 24, fill: color, children: [String(line)] })) });
const motion = (tree, period) => ({ type: "animate", period, opacity: [0.3, 1], children: [tree] });
const body = () => { throw new Error("SYNTHETIC ACTION BODY MUST NEVER RUN"); };
const actions = defineActions({
  jump: action(body), launch: action(body), focusOn: action(body), setLightsOff: action(body),
  complete: action(body, { expect: (id) => omnifocus.patch((data) => ({ ...data, pastDue: data.pastDue - 1, tasks: data.tasks.filter((task) => task.id !== id) })) }),
  setLamp: action(body, { expect: (payload) => govee.patch((data) => ({ ...data, lights: data.lights.map((light) => light.id === payload.id ? { ...light, on: payload.on } : light) })) }),
  setBrightness: action(body, { expect: (payload) => govee.patch((data) => ({ ...data, lights: data.lights.map((light) => light.id === payload.id ? { ...light, brightness: payload.value } : light) })) }),
  setTemperature: action(body, { expect: (payload) => govee.patch((data) => ({ ...data, lights: data.lights.map((light) => light.id === payload.id ? { ...light, temperature: payload.value } : light) })) }),
  setVolume: action(body, { expect: (value) => audio.patch((data) => ({ ...data, volume: value })) }),
  setMuted: action(body, { expect: (value) => audio.patch((data) => ({ ...data, muted: value })) }),
  setOutput: action(body, { expect: (value) => audio.patch((data) => ({ ...data, output: value })) }),
});
/** Shared UI owners retain meaning through page switches and explicit source refreshes. */
const night = state({ initial: false, on: { toggle: (value) => !value } });
const acknowledged = state({ initial: false, on: { mark: () => true } });
const meeting = state({ initial: false, on: { toggle: (value) => !value, off: () => false } });
const row = state({ initial: 0, on: { open: (_value, message) => message.now.getTime() }, expires: (value) => value === 0 ? undefined : new Date(value + 20_000) });
const mode = state({ initial: 0, on: { next: (value) => (value + 1) % 3 } });
const balance = state({ initial: false, on: { toggle: (value) => !value } });
const timeline = state({ initial: false, on: { show: () => true, hide: () => false } });
const focus = state({ initial: { length: 25, end: 0 }, on: {
  adjust: (value, message) => value.end ? value : { ...value, length: value.length + message.payload * 5 },
  start: (value, message) => ({ ...value, end: message.now.getTime() + value.length * 60_000 }),
  reset: (value) => ({ ...value, end: 0 }),
} });
const offTimer = state({ initial: { minutes: 0, end: 0 }, on: { next: (value, message) => {
  const minutes = value.minutes === 0 ? 15 : value.minutes === 15 ? 30 : value.minutes === 30 ? 60 : 0;
  return { minutes, end: message.now.getTime() + minutes * 60_000 };
} } });
const reading = (view) => ({ now: view.now, of: view.data(omnifocus), sessions: view.data(claude), cal: view.data(calendar), sound: view.data(audio), song: view.data(music), lights: view.data(govee), mac: view.data(settings), night: view.state(night), meeting: view.state(meeting), acknowledged: view.state(acknowledged), focus: view.state(focus), off: view.state(offTimer) });
const hm = (now) => String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
const focusText = (it) => {
  if (!it.focus.end || it.now.getTime() >= it.focus.end + 30_000) return String(it.focus.length).padStart(2, "0") + ":00";
  const seconds = Math.ceil((it.focus.end - it.now.getTime()) / 1000);
  return seconds <= 0 ? "done" : String(Math.floor(seconds / 60)).padStart(2, "0") + ":" + String(seconds % 60).padStart(2, "0");
};
/** A real container owns selection; refreshing reports must not recreate its owner. */
const tasks = container({ area: { rows: 1, columns: 9 }, shows: (view) => view.state(row) ? "open" : undefined, content: () => {
  const selected = state({ initial: null, on: { pick: (_value, message) => message.payload, clear: () => null } });
  return Array.from({ length: 9 }, (_unused, index) => key({
    read: (view) => ({ selected: view.state(selected), report: view.data(omnifocus) }),
    show: (it) => {
      const list = it.report.value?.tasks.filter((task) => task.list === "past due") ?? [];
      if (it.selected !== null) return index === 0 ? words([it.report.stale ? "selected stale" : "selected", it.selected]) : index === 1 ? words(["Done"]) : null;
      return list[index] ? words([it.report.stale ? "list stale" : "list", list[index].title]) : null;
    },
    tap: (it) => it.selected !== null ? index === 1 ? [actions.complete(it.selected), selected.clear()] : [] : selected.pick(it.report.value?.tasks.filter((task) => task.list === "past due")[index]?.id ?? "missing"),
  }));
} });
/** Fixed synthetic slots let tests prescribe outcomes independently of observer output. */
function cell(which, r, c) {
  return key({ read: reading, show: (it) => {
    if (which === "Work" && r === 0 && c < 4) {
      const session = it.sessions.value?.sessions[c];
      if (!session) return words(["…"]);
      const tree = words([session.id, session.name, it.sessions.stale ? "stale" : it.acknowledged ? "seen" : session.event], "#ff9f0a");
      return c === 0 && !it.acknowledged && !it.sessions.stale ? motion(tree, 800) : tree;
    }
    if (which === "Work" && r === 0 && c === 4) return words([String(it.sessions.value?.sessions.length ?? "…"), "claude"]);
    if (which === "Work" && r === 0 && c === 5) return words([String(it.of.value?.pastDue ?? "…"), it.of.value === undefined ? it.of.stale ? "past due first failure" : "past due waiting" : it.of.stale ? "past due stale" : "past due"], "#ff3b30");
    if (which === "Work" && r === 1 && c === 0) return it.night ? { type: "g" } : words(["Ghostty"], "#5e5ce6");
    if (which === "Work" && r === 2 && c === 0) return words([it.sound.value?.micMuted === false ? "live" : "muted", it.meeting ? "meeting" : "toggle"], it.sound.value?.micMuted === false ? "#ff453a" : "#8e8e93");
    if (which === "Work" && r === 3 && c === 4) {
      const automatic = it.now.getHours() === 11 && it.now.getMinutes() >= 30 || it.now.getHours() === 12 && it.now.getMinutes() < 35;
      return words([automatic || it.meeting ? "meeting on" : "meeting off"]);
    }
    if (which === "Work" && r === 3 && c === 5) return focusText(it) === "done" ? motion(words(["done", "focus"], "#30d158"), 600) : words([focusText(it), "focus"], "#5e5ce6");
    if (which === "Work" && r === 3 && c === 6 || which === "Home" && r === 3 && c === 2) return words([hm(it.now), it.now.getDay() === 6 ? "Sat 7 Nov" : "Mon 2 Nov"], it.now.getDay() === 6 ? "#ffd9a0" : "#ffffff");
    if (which === "Work" && r === 3 && c === 8 || which === "Home" && r === 0 && c === 6) return words([String(it.lights.value?.lights.filter((light) => light.online && light.on).length ?? "…") + " on", it.lights.stale ? "stale" : "lights"]);
    if (which === "Home" && r === 0 && c === 3) return words([it.lights.value?.lights.find((light) => light.id === "floor")?.on ? "floor on" : "floor off"]);
    if (which === "Home" && r === 1 && c === 6) return words([it.off.minutes && it.off.end > it.now.getTime() ? String(Math.ceil((it.off.end - it.now.getTime()) / 60_000)) + "m" : "off", "timer"]);
    if (which === "Home" && r === 2 && c === 7) return songTree(it.song.value);
    if (which === "Home" && r === 2 && c === 8) return words([it.song.value?.loved ? "love" : "not loved"], "#ff375f");
    if (which === "Home" && r === 3 && c === 3) return words([it.cal.value?.events.length ? "next" : "free", "no more today"]);
    if (which === "Work" && r === 3 && c < 4) return words([it.cal.value?.events.find((event) => event.start > it.now && !event.allDay && event.answer !== "declined")?.title ?? "free", String(c)]);
    return words([which, String(r) + "," + String(c)]);
  }, tap: (it) => {
    if (which === "Work" && r === 0 && c < 4) return actions.jump(it.sessions.value?.sessions[c]?.id ?? "missing");
    if (which === "Work" && r === 0 && c === 4) return actions.jump("s-2");
    if (which === "Work" && r === 0 && c === 5) return row.open();
    if (which === "Work" && r === 1 && c === 0) return actions.launch("Ghostty");
    if (which === "Work" && r === 3 && c === 4) return meeting.toggle();
    if (which === "Work" && r === 2 && c === 8) return meeting.off();
    if (which === "Work" && r === 3 && c === 5) return [focus.start(), actions.focusOn()];
    if (which === "Home" && r === 3 && c === 1) return night.toggle();
    if (which === "Home" && r === 0 && c === 3) return actions.setLamp({ id: "floor", on: true });
    if (which === "Home" && r === 1 && c === 6) return [offTimer.next(), actions.setLightsOff(it.off.minutes === 0 ? 15 : 30)];
    if (which === "Work" && r === 3 && c === 0) return actions.launch("calendar");
    return [];
  }, hold: which === "Work" && r === 0 && c === 0 ? acknowledged.mark() : [] });
}
/** The marquee has an inner motion after a separately painted outer group. */
function songTree(song) {
  if (!song) return words(["…"]);
  return { type: "g", children: [words([song.artist]), { type: "animate", period: 4000, translate: [[0, 0], [-100, 0]], children: [words([song.title, String(song.position) + "/" + String(song.duration)])] }] };
}
/** All six public dials share actual source readings and expected action patches. */
const dials = {};
for (let number = 1; number <= 6; number++) dials[number] = dial({ read: (view) => ({ ...reading(view), mode: view.state(mode), balance: view.state(balance) }), show: (it) => {
  if (number === 1) return words([it.sound.value?.output ?? "…", it.sound.value?.muted ? "muted" : String(it.sound.value?.volume ?? "…")]);
  if (number === 2) return songTree(it.song.value);
  if (number === 3) { const light = it.lights.value?.lights[0]; return words(["desk", it.mode === 1 ? "warm " + String(light?.temperature) + "K" : "bright " + String(light?.brightness)]); }
  if (number === 4) return words([it.balance ? "balance" : "key lights", "L " + String(it.lights.value?.lights[1]?.brightness) + " · R " + String(it.lights.value?.lights[2]?.brightness)]);
  if (number === 5) return words(["calendar"]);
  return words(["focus", focusText(it)]);
}, turn: (ticks, it) => {
  if (number === 1) return [timeline.hide(), actions.setVolume(it.sound.value.volume + ticks * 2)];
  if (number === 3) return [timeline.hide(), actions.setTemperature({ id: "desk", value: it.lights.value.lights[0].temperature + ticks * 100 })];
  if (number === 4) return [timeline.hide(), actions.setBrightness({ id: "keyL", value: it.lights.value.lights[1].brightness + (it.balance ? -ticks : ticks * 2) }), actions.setBrightness({ id: "keyR", value: it.lights.value.lights[2].brightness + (it.balance ? ticks : ticks * 2) })];
  return [timeline.hide(), focus.adjust(ticks)];
}, press: (it) => number === 1 ? [timeline.hide(), actions.setMuted(!it.sound.value.muted)] : number === 3 ? [timeline.hide(), mode.next()] : number === 6 ? [timeline.hide(), focus.start(), actions.focusOn()] : timeline.hide(),
 hold: (it) => number === 1 ? actions.setOutput("Living Room HomePod") : number === 4 ? balance.toggle() : number === 5 ? timeline.show() : focus.reset(),
});
export default defineDeck({ device: STREAM_DECK_PLUS_XL, start: (now) => now.getDay() === 6 || now.getDay() === 0 ? "Home" : "Work", pages: ["Work", "Home"].map((name) => page(name, [...Array.from({ length: 36 }, (_unused, index) => at(Math.floor(index / 9), index % 9, cell(name, Math.floor(index / 9), index % 9))), ...(name === "Work" ? [at(1, 0, tasks)] : [])])), dials, strip: stripLayer({ read: (view) => view.state(timeline), show: (shown) => shown ? words(["timeline 08:00—18:00"]) : null }) });
`;

/** A standalone consumer has only the public packed-artifact layout, not workspace resolution. */
export async function createWholeDeckFixture(): Promise<{ dir: string; project: string; mappingFile: string }> {
  const dir = await mkdtemp(join(tmpdir(), "liquideck-whole-deck-observer-"));
  try {
    const project = join(dir, "project");
    await mkdir(join(project, "src"), { recursive: true });
    await mkdir(join(project, "test"), { recursive: true });
    const root = fileURLToPath(new URL("../../", import.meta.url));
    for (const name of ["core", "testing"]) {
      const target = join(project, "node_modules", "@liquideck", name);
      await mkdir(target, { recursive: true });
      await cp(join(root, "packages", name, "dist"), join(target, "dist"), { recursive: true });
      await cp(join(root, "packages", name, "package.json"), join(target, "package.json"));
    }
    await writeFile(join(project, "package.json"), JSON.stringify({ name: "synthetic-whole-deck-observer", private: true, type: "module" }));
    await writeFile(join(project, "tsconfig.json"), JSON.stringify({ compilerOptions: { target: "ES2024", module: "NodeNext" } }));
    const declared = wholeDeckDeclaredReports();
    const reports = Object.fromEntries(WHOLE_DECK_FAMILIES.map((family) => [family, Object.fromEntries(Object.entries(declared[family]).map(([variant, data]) => [variant, family === "audio" && isRecord(data) ? { ...data, connected: Array.isArray(data["connected"]) ? data["connected"].map((name: unknown) => ({ name })) : [] } : data]))]));
    const sourceLines = ["/** Synthetic source declarations: bodies must stay unrun. */", 'import { defineSource } from "@liquideck/core";', ...WHOLE_DECK_FAMILIES.map((family) => `export const ${family} = defineSource({ name: "fixture-${family}", shape: ${JSON.stringify(shapeOf(Object.values(reports[family] ?? {})))}, cadenceMs: 60_000, fetch: () => { throw new Error("SYNTHETIC FETCH MUST NEVER RUN"); } });`)];
    const sourceText = `${sourceLines.join("\n")}\n`;
    const dataText = `/** Literal authored fixture reports, separate from observed picture expectations. */\nexport const reports = ${literal(reports)};\n`;
    await writeFile(join(project, "src", "sources.ts"), sourceText);
    await writeFile(join(project, "src", "deck.ts"), DECK_SOURCE);
    await writeFile(join(project, "test", "data.ts"), dataText);
    const hash = (text: string): string => createHash("sha256").update(text).digest("hex");
    const sources = WHOLE_DECK_FAMILIES.map((family, index) => ({
      family, purpose: "app", name: `fixture-${family}`, shape: shapeOf(Object.values(reports[family] ?? {})), cadenceMs: 60_000, keep: null,
      declaration: { file: "src/sources.ts", firstLine: index + 3, quote: sourceLines[index + 2], sha256: hash(sourceText) },
      cadence: { file: "src/sources.ts", firstLine: index + 3, quote: sourceLines[index + 2], sha256: hash(sourceText) },
      plan: { value: family === "audio" ? { op: "record", fields: { volume: { op: "read", path: ["volume"] }, muted: { op: "read", path: ["muted"] }, output: { op: "read", path: ["output"] }, micMuted: { op: "read", path: ["micMuted"] }, connected: { op: "list", path: ["connected"], filter: null, sort: [], item: { op: "record", fields: { name: { op: "read", path: [] } } } } } } : { op: "read", path: [] }, omitted: [], counts: [] },
      variants: Object.fromEntries(Object.entries(declared[family]).map(([variant]) => [variant, { value: encodeValue(reports[family]?.[variant]), citations: [{ file: "test/data.ts", firstLine: 1, quote: dataText.trimEnd(), sha256: hash(dataText) }] }])),
    }));
    const mappingFile = join(dir, "observer-mapping.json");
    await writeFile(mappingFile, `${JSON.stringify({ contract: WHOLE_DECK_CONTRACT, pages: { Work: "Work", Home: "Home" }, layout: { file: "src/deck.ts", firstLine: 1, quote: DECK_SOURCE.trimEnd(), sha256: hash(DECK_SOURCE) }, sources }, null, 2)}\n`);
    // Reading through the normal filesystem also proves the synthetic mapping
    // is a concrete artifact outside the project, not an observer-only export.
    await readFile(mappingFile);
    return { dir, project, mappingFile };
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}
