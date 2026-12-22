/**
 * Event order and timing of every page flip in the PR #170 run's log, for
 * modelling the app in the fake SDK and the simulator.
 *
 * Usage: `node experiments/08-device-checks/burst-detail.ts [log]`
 * (default `logs/pr170.jsonl`).
 *
 * A flip is a burst of `willDisappear`/`willAppear` events less than 500 ms
 * apart. For each one it prints what came just before (a key-up and the
 * page request it caused, or nothing for a swipe), the latency from the
 * request to the first event, the burst's span, the order of the two kinds
 * (all disappears before the first appear, or interleaved), the controller
 * order of the appears (keys then dials or mixed), and the pages each kind
 * carries.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

interface Entry { t: number; ev: string; where?: string; pageIndex?: number; settings?: { page?: string }; runtimePage?: string }
const here = dirname(fileURLToPath(import.meta.url));
const entries = readFileSync(process.argv[2] ?? join(here, "logs", "pr170.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as Entry);
const ts = (t: number) => `${new Date(t).toTimeString().slice(0, 8)}.${String(t % 1000).padStart(3, "0")}`;

const bursts: Entry[][] = [];
for (const e of entries) {
  if (e.ev !== "appear" && e.ev !== "disappear") continue;
  const current = bursts.at(-1);
  const last = current?.at(-1);
  if (current !== undefined && last !== undefined && e.t - last.t < 500) current.push(e);
  else bursts.push([e]);
}
bursts.forEach((burst, index) => {
  const first = burst[0]!;
  const lastEvent = burst.at(-1)!;
  // A request answered by an earlier flip is not this flip's cause.
  const after = index === 0 ? 0 : bursts[index - 1]!.at(-1)!.t;
  const before = entries.filter((e) => e.t <= first.t && e.t > after && e.t > first.t - 3000 && (e.ev === "page-request" || e.ev === "keyUp" || e.ev === "keyDown"));
  const request = before.findLast((e) => e.ev === "page-request");
  const keyUp = before.findLast((e) => e.ev === "keyUp");
  const appears = burst.filter((e) => e.ev === "appear");
  const disappears = burst.filter((e) => e.ev === "disappear");
  const firstAppear = burst.findIndex((e) => e.ev === "appear");
  const lastDisappear = burst.findLastIndex((e) => e.ev === "disappear");
  const order = disappears.length === 0 ? "appears only" : lastDisappear < firstAppear ? "all disappears, then all appears" : `interleaved (${String(burst.slice(firstAppear).filter((e) => e.ev === "disappear").length)} disappears after the first appear)`;
  const dialFirstAt = appears.findIndex((e) => e.where?.startsWith("d") === true);
  const keyAfterDial = appears.slice(dialFirstAt + 1).some((e) => e.where?.startsWith("r") === true);
  const set = (list: Entry[], f: (e: Entry) => string | undefined) => [...new Set(list.map(f))].join(",");
  console.log(`${ts(first.t)} flip: ${String(disappears.length)} disappear (page ${set(disappears, (e) => e.settings?.page)}), ${String(appears.length)} appear (page ${set(appears, (e) => e.settings?.page)}); span ${String(lastEvent.t - first.t)} ms; ${order}`);
  console.log(`  cause: ${request === undefined ? "no page request (device-side: swipe, install or switch)" : `page request index ${String(request.pageIndex)} at ${ts(request.t)}${keyUp === undefined ? "" : `, ${String(request.t - keyUp.t)} ms after key-up at ${keyUp.where ?? "?"}`}; first event ${String(first.t - request.t)} ms after the request`}`);
  console.log(`  appear order: ${dialFirstAt < 0 ? "keys only" : keyAfterDial ? "keys and dials mixed" : `${String(dialFirstAt)} keys, then dials`}; runtime page on appears: ${set(appears, (e) => e.runtimePage)}`);
  if (index > 0) console.log(`  ${String(first.t - bursts[index - 1]!.at(-1)!.t)} ms after the previous flip ended`);
});
