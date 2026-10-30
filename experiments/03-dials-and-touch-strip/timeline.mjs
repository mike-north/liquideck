/**
 * Prints a compact, human-readable timeline of every *input* event in
 * events.jsonl (dial rotate/down/up, touch taps) after a given marker, plus
 * derived facts: press durations, pressed-while-rotating, tick batching per
 * burst, taps grouped into "sweeps" (taps on different slices < 300 ms apart).
 * Usage: node timeline.mjs [marker-substring]
 */
import { readFileSync } from "node:fs";
const marker = process.argv[2] ?? "phase A: single page";
const lines = readFileSync(new URL("./events.jsonl", import.meta.url), "utf8").trim().split("\n").map((l) => JSON.parse(l));
let start = lines.findIndex((e) => e.kind === "probe.marker" && String(e.payload.marker).includes(marker));
if (start < 0) start = 0;
const evs = lines.slice(start).filter((e) => ["dialRotate", "dialDown", "dialUp", "touchTap", "probe.marker"].includes(e.kind));
const t0 = evs.length ? Date.parse(evs[0].t) : 0;
let lastT = t0;
const downAt = new Map();
let bursts = [];
let burst = null;
for (const e of evs) {
	const t = Date.parse(e.t);
	const rel = ((t - t0) / 1000).toFixed(3);
	const gap = (t - lastT).toFixed(0).padStart(5);
	lastT = t;
	const p = e.payload ?? {};
	const col = p.coordinates?.column;
	let desc = "";
	if (e.kind === "probe.marker") desc = `--- ${p.marker}`;
	else if (e.kind === "dialRotate") {
		desc = `dial${col} rotate ticks=${String(p.ticks).padStart(3)} pressed=${p.pressed}`;
		if (burst && burst.col === col && t - burst.last < 300) { burst.n++; burst.ticks += Math.abs(p.ticks); burst.maxAbs = Math.max(burst.maxAbs, Math.abs(p.ticks)); burst.last = t; }
		else { burst = { col, first: t, last: t, n: 1, ticks: Math.abs(p.ticks), maxAbs: Math.abs(p.ticks) }; bursts.push(burst); }
	} else if (e.kind === "dialDown") { desc = `dial${col} DOWN`; downAt.set(col, t); }
	else if (e.kind === "dialUp") { const d = downAt.get(col); desc = `dial${col} UP   held=${d ? t - d : "?"} ms`; downAt.delete(col); }
	else if (e.kind === "touchTap") desc = `strip${col} tap pos=[${p.tapPos}] hold=${p.hold} item=${p.item ?? "-"}`;
	console.log(`${rel.padStart(8)}s +${gap}ms  ${desc}`);
}
console.log("\nrotation bursts (same dial, gaps < 300 ms):");
for (const b of bursts) {
	const dur = b.last - b.first;
	console.log(`  dial${b.col}: ${b.n} events, ${b.ticks} |ticks| over ${dur} ms -> ${b.n > 1 ? (b.n / (dur / 1000)).toFixed(1) : "n/a"} ev/s, ${dur ? (b.ticks / (dur / 1000)).toFixed(0) : "n/a"} ticks/s, max |ticks| per event ${b.maxAbs}`);
}
