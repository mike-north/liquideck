/**
 * Source admission evidence from the existing public recording test deck.
 * Source/Feed faces hide kind and retention: the observer reads the initial
 * Reading and, for a declared feed, verifies saturation with literal mapped
 * events. Kept sources retain only their settled declaration-owned initial
 * data, with no injected write or failure. These are mapping facts, never
 * reading-question prediction truth. Kept admission supports record initial
 * data only; arrays, scalars, null and root Dates are unsupported.
 */
import { isDeepStrictEqual } from "node:util";

import { isRecord } from "./scenario.ts";

/** Detached public readings prove kind, feed retention or a kept source's stable initial data. */
export interface SourceInspection {
  readonly purpose: "whole-deck-source-admission";
  readonly at: "2026-11-02T10:40";
  readonly clock: Date;
  readonly kind: "polled" | "feed" | "kept";
  readonly retained: number | null;
  readonly delivered: number;
  readonly before: unknown;
  readonly after: unknown;
}

/** Validate inert source-inspection evidence without consulting private core internals or replaying it. */
export function parseSourceInspection(raw: unknown): SourceInspection {
  if (!isRecord(raw) || Object.keys(raw).sort().join(",") !== "after,at,before,clock,delivered,kind,purpose,retained" || raw["purpose"] !== "whole-deck-source-admission" || raw["at"] !== "2026-11-02T10:40" || !(raw["clock"] instanceof Date) || !Number.isFinite(raw["clock"].getTime()) || typeof raw["delivered"] !== "number" || !Number.isSafeInteger(raw["delivered"]) || raw["delivered"] < 0) throw new Error("Malformed public source-inspection evidence.");
  if (raw["kind"] === "polled") {
    if (raw["before"] !== undefined || raw["after"] !== undefined || raw["retained"] !== null || raw["delivered"] !== 0) throw new Error("A polled source inspection must retain its unanswered first fetch.");
  } else if (raw["kind"] === "feed") {
    const before = raw["before"]; const after = raw["after"]; const retained = raw["retained"];
    if (!Array.isArray(before) || before.length !== 0 || !Array.isArray(after) || typeof retained !== "number" || !Number.isSafeInteger(retained) || retained < 0 || retained !== after.length || retained > raw["delivered"]) throw new Error("Malformed feed retention observation.");
    for (const [index, event] of after.entries()) {
      if (!isRecord(event) || !(event["at"] instanceof Date) || event["at"].getTime() !== raw["clock"].getTime() || event["seq"] !== raw["delivered"] - retained + index + 1) throw new Error("Feed admission must retain actual ordered public event stamps.");
    }
  } else if (raw["kind"] === "kept") {
    if (!isRecord(raw["before"]) || raw["before"] instanceof Date) throw new Error("Kept source inspection has unsupported initial shape; record data is required.");
    if (!isDeepStrictEqual(raw["before"], raw["after"]) || raw["retained"] !== null || raw["delivered"] !== 0) throw new Error("A kept source inspection must retain only its stable initial data, without deliveries.");
  } else throw new Error("Unknown public source kind.");
  return raw as unknown as SourceInspection;
}
