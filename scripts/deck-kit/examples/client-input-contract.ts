/**
 * Compile-only outcomes for the source's client boundary. The logic accepts
 * only what it reads, while production keeps the client's real arguments,
 * response variants and fetch assignability. This function never runs.
 */
import type { OFTask, queryTasks } from "@ofocus/sdk";
import { expectTypeOf } from "vitest";
import { listsAt } from "../../../deck-kit/examples/src/sources/omnifocus.js";

/** The source's seam, extracted rather than duplicated by its tests. */
type Query = Parameters<typeof listsAt>[1];
/** The list variant still carries the client's pagination and completeness. */
type ListAnswer = Extract<NonNullable<Awaited<ReturnType<Query>>["data"]>, { kind: "list" }>;
/** Only the fields the source consumes, with explicit date-boundary semantics. */
type InputTask = ListAnswer["items"][number];

/** Type assertions are checked by tsc; no client or source executes here. */
export function clientInputContract(realQuery: typeof queryTasks): void {
  expectTypeOf<Parameters<Query>>().toEqualTypeOf<Parameters<typeof queryTasks>>();
  expectTypeOf<InputTask["id"]>().toEqualTypeOf<OFTask["id"]>();
  expectTypeOf<InputTask["name"]>().toEqualTypeOf<OFTask["name"]>();
  expectTypeOf<Pick<ListAnswer, "hasMore" | "offset" | "limit" | "totalCount" | "returnedCount">>()
    .toEqualTypeOf<Pick<Extract<NonNullable<Awaited<ReturnType<typeof queryTasks>>["data"]>, { kind: "list" }>, "hasMore" | "offset" | "limit" | "totalCount" | "returnedCount">>();
  expectTypeOf(realQuery).toExtend<Query>();

  const minimal: InputTask = { id: "sentinel", name: "Only consumed fields", effectiveDueDate: null };
  const parsed: InputTask = { ...minimal, effectiveDueDate: new Date("2026-11-02T10:40") };
  const absent: InputTask = { id: "absent", name: "Missing projection is rejected at runtime" };
  const wire: InputTask = { ...minimal, effectiveDueDate: "2026-11-02" };
  void [parsed, absent, wire];

  // @ts-expect-error A consumed client field remains required.
  const unnamed: InputTask = { id: "sentinel", effectiveDueDate: null };
  // @ts-expect-error A changed client id cannot be hidden by the seam.
  const wrongId: InputTask = { id: 1, name: "Wrong id", effectiveDueDate: null };
  // @ts-expect-error Adding a consumed field requires the fixtures to provide it explicitly.
  const expanded: InputTask & Pick<OFTask, "flagged"> = minimal;
  // @ts-expect-error The source must deliberately widen its seam before reading another field.
  void minimal.flagged;
  // @ts-expect-error The client's query argument contract is retained.
  const incompatible: Query = (options: { all: string }) => realQuery({ all: options.all === "yes" });
  void [unnamed, wrongId, expanded, incompatible];
}
