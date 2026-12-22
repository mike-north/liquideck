/** Whole-deck transport is a closed private protocol, preserving the public test deck's event semantics. */
import { describe, expect, it } from "vitest";

import { parseRequest, parseSnapshot } from "./wire.ts";

describe("whole-deck request admission", () => {
  it.each([
    { id: 0, op: "advance", deck: 0, ms: 630_000 },
    { id: 1, op: "flipTo", deck: 0, page: "Home" },
    { id: 2, op: "dialTurn", deck: 0, number: 4, ticks: -2 },
    { id: 3, op: "dialPress", deck: 0, number: 1 },
    { id: 4, op: "dialHold", deck: 0, number: 5 },
    { id: 7, op: "inspectSource", source: 0, keep: 1, value: { n: 1 } },
    { id: 6, op: "disconnect", deck: 0, source: 1 },
    { id: 8, op: "snapshot", deck: 0 },
    { id: 5, op: "failRun", deck: 0, action: "toggle", message: "refused" },
  ])("admits the exact public operation $op", (request) => {
    expect(parseRequest(JSON.stringify(request))).toEqual(request);
  });

  it.each([
    { id: 0, op: "worldAction", deck: 0 },
    { id: 0, op: "inspectSource", source: 0, keep: 0, value: {} },
    { id: 0, op: "inspectSource", source: 0, keep: -1, value: {} },
    { id: 0, op: "inspectSource", source: 0, keep: 1.5, value: {} },
    { id: -1, op: "replug", deck: 0 },
    { id: 0, op: "tap", deck: 0, row: 4, column: 0 },
    { id: 0, op: "tap", deck: 0, row: 0, column: 9 },
    { id: 0, op: "replug", deck: -1 },
    { id: 0, op: "advance", deck: 0, ms: -1 },
    { id: 0, op: "advance", deck: 0, ms: 1.2 },
    { id: 0, op: "dialTurn", deck: 0, number: 0, ticks: 2 },
    { id: 0, op: "dialTurn", deck: 0, number: 7, ticks: 2 },
    { id: 0, op: "dialTurn", deck: 0, number: 4, ticks: 1.5 },
    { id: 0, op: "flipTo", deck: 0, page: "" },
    { id: 0, op: "failRun", deck: 0, action: "", message: "failed" },
    { id: 0, op: "start", at: "2026-02-30T10:40" },
    { id: 0, op: "start", at: "2026-11-02T10:40Z" },
    { id: 0, op: "replug", deck: 0, retry: true },
    { id: 0, op: "serve", deck: 0, source: 0, value: { $date: "bad" } },
  ])("refuses malformed, unknown or out-of-bounds requests %#", (request) => {
    expect(() => parseRequest(JSON.stringify(request))).toThrow();
  });
});

it("preserves dial and strip reads/projections through the sealed facade rather than returning fabricated empty texts", async () => {
  const { Duplex } = await import("node:stream");
  const { WireClient, sealedDeck } = await import("./sealed-runner.ts");
  const { encodeValue } = await import("./wire.ts");
  const projection = { texts: ["desk", "warm 5300K"], color: "#ffe4ce", glow: 0.8, moves: null };
  const control = { texts: ["desk", "warm 5300K"], shows: { projection } };
  const blank = { texts: [], shows: null };
  const tree = { type: "text", x: 0, y: 20, children: ["desk"] };
  const snapshot = { page: "Work", keys: Array.from({ length: 36 }, () => blank), fired: [], pictures: { keys: Array.from({ length: 36 }, () => null), dials: Array.from({ length: 6 }, () => tree), strip: tree }, controls: { dials: Array.from({ length: 6 }, () => control), strip: control } };
  const operations: string[] = [];
  const wire = new Duplex({ read() { /* The scripted child pushes a reply for each request. */ }, write(chunk: Buffer, _encoding, done) {
    const request = JSON.parse(chunk.toString("utf8")) as { id: number; op: string };
    operations.push(request.op);
    const value = request.op === "load" ? { sources: [] } : request.op === "start" ? { deck: 0, snapshot } : snapshot;
    setImmediate(() => this.push(`${JSON.stringify({ id: request.id, value: encodeValue(value) })}\n`)); done();
  } });
  const loaded = await sealedDeck(new WireClient(wire), "/synthetic/project", "/synthetic/deck.mjs");
  const live = await loaded.startDeck(loaded.deck, { at: "2026-11-02T10:40" });
  await live.evidence?.();
  expect(operations).toEqual(["load", "start", "snapshot"]);
  expect(live.dial?.(3).texts).toEqual(["desk", "warm 5300K"]);
  expect(live.strip?.texts).toEqual(["desk", "warm 5300K"]);
  expect(loaded.projectTree(live.dial?.(3).shows)).toEqual(projection);
  expect(loaded.projectTree(live.strip?.shows)).toEqual(projection);
});

/** Whole evidence rejects invalid summaries while legacy count evidence preserves its numeric wire contract. */
it.each([
  { glow: Number.NaN, moves: null },
  { glow: Number.POSITIVE_INFINITY, moves: null },
  { glow: 1, moves: { period: Number.NaN, duration: null, start: null } },
  { glow: 1, moves: { period: null, duration: Number.POSITIVE_INFINITY, start: null } },
  { glow: 1, moves: { period: null, duration: null, start: "not-a-date" } },
])("rejects malformed whole-deck projection summaries %# without changing legacy count snapshots", (fields) => {
  const control = { texts: [], shows: { projection: { texts: [], color: null, ...fields } } };
  const legacy = { page: "Work", keys: Array.from({ length: 36 }, () => control), fired: [] };
  expect(() => parseSnapshot(legacy)).not.toThrow();
  const pictures = { keys: Array.from({ length: 36 }, () => null), dials: Array.from({ length: 6 }, () => null), strip: null };
  const controls = { dials: Array.from({ length: 6 }, () => control), strip: control };
  expect(() => parseSnapshot({ ...legacy, controls, pictures })).toThrow(/projection|finite|date/i);
});

it("refuses unsupported facade surface readings instead of fabricating empty text or null pictures", async () => {
  const { Duplex } = await import("node:stream");
  const { WireClient, sealedDeck } = await import("./sealed-runner.ts");
  const { encodeValue } = await import("./wire.ts");
  const blank = { texts: [], shows: null };
  const snapshot = { page: "Work", keys: Array.from({ length: 36 }, () => blank), fired: [] };
  const wire = new Duplex({ read() { /* Scripted count-only replies intentionally have no surface capability. */ }, write(chunk: Buffer, _encoding, done) {
    const request = JSON.parse(chunk.toString("utf8")) as { id: number; op: string };
    const value = request.op === "load" ? { sources: [] } : { deck: 0, snapshot };
    setImmediate(() => this.push(`${JSON.stringify({ id: request.id, value: encodeValue(value) })}\n`)); done();
  } });
  const loaded = await sealedDeck(new WireClient(wire), "/synthetic/project", "/synthetic/deck.mjs");
  const live = await loaded.startDeck(loaded.deck, { at: "2026-11-02T10:40" });
  expect(() => live.dial?.(1).texts).toThrow(/surface|unsupported|unavailable/i);
  expect(() => live.dial?.(1).shows).toThrow(/surface|unsupported|unavailable/i);
  expect(() => live.strip?.texts).toThrow(/surface|unsupported|unavailable/i);
  expect(() => live.strip?.shows).toThrow(/surface|unsupported|unavailable/i);
});

it("retains permissive numeric surface summaries without requiring strict whole drawing evidence", () => {
  const control = { texts: ["invalid glow"], shows: { projection: { texts: ["invalid glow"], color: null, glow: Number.NaN, moves: null } } };
  const snapshot = { page: "Work", keys: Array.from({ length: 36 }, () => control), fired: [], controls: { dials: Array.from({ length: 6 }, () => control), strip: control } };
  expect(() => parseSnapshot(snapshot)).not.toThrow();
});

it.each([
  { dials: [], strip: { texts: [], shows: null } },
  { dials: Array.from({ length: 6 }, () => ({ texts: [], shows: null })) },
  { dials: Array.from({ length: 6 }, () => ({ texts: [], shows: null })), strip: { texts: [], shows: null }, extra: true },
  { dials: Array.from({ length: 6 }, () => ({ texts: [], shows: null, unknown: true })), strip: { texts: [], shows: null } },
])("rejects malformed current surface summaries %#", (controls) => {
  const blank = { texts: [], shows: null };
  expect(() => parseSnapshot({ page: "Work", keys: Array.from({ length: 36 }, () => blank), fired: [], controls })).toThrow();
});
