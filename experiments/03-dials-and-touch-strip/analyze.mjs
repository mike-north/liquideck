#!/usr/bin/env node
/**
 * Summarises events.jsonl: counts per event kind, rotation tick statistics
 * (tick sizes, inter-arrival times, batching evidence), and touch taps.
 * Usage: node analyze.mjs [path/to/events.jsonl]
 */
import { readFileSync } from "node:fs";

const path = process.argv[2] ?? new URL("./events.jsonl", import.meta.url);
const events = readFileSync(path, "utf8")
	.split("\n")
	.filter(Boolean)
	.map((l) => JSON.parse(l));

const counts = {};
for (const e of events) counts[e.kind] = (counts[e.kind] ?? 0) + 1;
console.log("events by kind:", counts);

const rot = events.filter((e) => e.kind === "dialRotate");
if (rot.length) {
	const ticks = rot.map((e) => e.payload.ticks);
	const hist = {};
	for (const t of ticks) hist[t] = (hist[t] ?? 0) + 1;
	console.log("dialRotate ticks histogram (ticks -> count):", hist);
	console.log("pressed-while-rotating count:", rot.filter((e) => e.payload.pressed).length);
	// Inter-arrival time between consecutive rotate events on the same dial.
	const byCtx = new Map();
	for (const e of rot) {
		const k = e.payload.coordinates?.column ?? "?";
		if (!byCtx.has(k)) byCtx.set(k, []);
		byCtx.get(k).push(e.mono);
	}
	for (const [col, monos] of byCtx) {
		const gaps = monos.slice(1).map((m, i) => m - monos[i]).filter((g) => g < 2000);
		if (!gaps.length) continue;
		gaps.sort((a, b) => a - b);
		const p = (q) => gaps[Math.min(gaps.length - 1, Math.floor(q * gaps.length))].toFixed(1);
		console.log(`dial column ${col}: ${monos.length} rotate events; gap ms min ${p(0)} p50 ${p(0.5)} p90 ${p(0.9)} max ${p(0.999)}`);
	}
}

const taps = events.filter((e) => e.kind === "touchTap");
for (const t of taps) console.log("touchTap", t.t, "col", t.payload.coordinates?.column, "pos", t.payload.tapPos, "hold", t.payload.hold);

const errors = events.filter((e) => e.kind === "probe.error");
if (errors.length) console.log("errors:", errors);
