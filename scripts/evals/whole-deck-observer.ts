/**
 * Drive the accepted reading setups on independent recording-world decks.
 * A fixed event/part manifest controls what is observed; checked mappings
 * translate authored data, never pictures. Each lifecycle retains all
 * events, complete surface trees and cumulative dispatches. World bodies
 * remain unrun, and partial autonomous/nested effects remain unobserved.
 */
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import { HOLD_MS } from "@liquideck/core";

import { PAGE, firedJson, projectionJson } from "../fixtures/deck.ts";
import type { LoadedDeck, RuntimeFired, RuntimeSource, RuntimeShown, RuntimeTestDeck } from "../fixtures/deck.ts";
import { pictureEvidence } from "./picture-evidence.ts";
import type { MappedSource, WholeDeckMappingAdmission } from "./whole-deck-mapping.ts";
import { mappedWholeDeckReport, validateWholeDeckMapping } from "./whole-deck-mapping.ts";
import { SCORING_ZONE } from "./truth.ts";
import { WHOLE_DECK_CONTRACT } from "./whole-deck-protocol.ts";
import { parseSnapshot } from "./wire.ts";
import type { Snapshot } from "./wire.ts";

export { validateWholeDeckMapping };

/** Parts are the preserved original reader partitions, followed by the separate four-part RT23. */
interface PartSpec {
  readonly id: string;
  readonly question: string;
  readonly kind: "shows" | "fires";
  readonly ordinal: number;
  readonly cross: boolean;
  readonly worldLimited: boolean;
}
/** Shows entries are individual parts; every question also has one Fires part, including historical empty action-key arrays. */
const SHOW_PARTS = [2, 1, 3, 2, 2, 1, 1, 2, 1, 2, 5, 0, 4, 3, 1, 2, 3, 3, 2, 2, 3, 3, 3] as const;
/** A part's identity remains stable even when its observation is unavailable. */
export const WHOLE_DECK_PARTS: readonly PartSpec[] = SHOW_PARTS.flatMap((shows, index) => {
  const question = `RT${String(index + 1).padStart(2, "0")}`;
  return (["shows", "fires"] as const).flatMap((kind) => Array.from({ length: kind === "shows" ? shows : 1 }, (_, part) => ({ id: `${question}.${kind}.${String(part + 1)}`, question, kind, ordinal: part + 1, cross: index < 10, worldLimited: kind === "fires" && ["RT14", "RT16", "RT19"].includes(question) })));
});

/** Inert events retain the actual source identity/value, refresh choice and control coordinates. */
export type WholeDeckEvent =
  | { readonly op: "start"; readonly at: string }
  | { readonly op: "serve" | "emit"; readonly source: string; readonly family: string; readonly variant: string; readonly value: unknown }
  | { readonly op: "fail" | "disconnect"; readonly source: string; readonly message: string }
  | { readonly op: "refresh"; readonly reason: string }
  | { readonly op: "tap" | "hold"; readonly row: number; readonly column: number }
  | { readonly op: "dialPress" | "dialHold"; readonly number: number }
  | { readonly op: "dialTurn"; readonly number: number; readonly ticks: number }
  | { readonly op: "advance"; readonly ms: number }
  | { readonly op: "flipTo"; readonly page: string }
  | { readonly op: "failRun"; readonly action: string; readonly message: string; readonly outcome: "injected" | "unavailable"; readonly error: string | null };
/** A trace is retained after every event, including data delivery and refresh, not only scored moments. */
export interface WholeDeckTrace {
  readonly event: WholeDeckEvent;
  readonly snapshot: Snapshot;
}
/** An asked picture/action part points to actual retained evidence, never a grader key. */
export interface WholeDeckObservedPart extends PartSpec {
  readonly status: "observed" | "unobserved";
  readonly reason: string | null;
  readonly trace: number;
  readonly targets: readonly string[];
  /** Fires parts retain the exact dispatch interval, even when nested effects remain unobserved. */
  readonly dispatches: readonly RuntimeFired[];
}
/** Each question starts independently; all of its meaningful state survives its own delivered sequence. */
export interface WholeDeckQuestionObservation {
  readonly id: string;
  readonly traces: readonly WholeDeckTrace[];
  readonly parts: readonly WholeDeckObservedPart[];
}
/** A sealed observation corpus is bound to the admitted mapping before any reader is called. */
export interface WholeDeckObservations {
  /** Actual existing sealed execution zone; local data instants must match these local question clocks. */
  readonly zone: typeof SCORING_ZONE;
  readonly contract: typeof WHOLE_DECK_CONTRACT;
  readonly mappingSha256: string;
  readonly questions: readonly WholeDeckQuestionObservation[];
}

/** A capability failure is an admission/observer failure, never a zero or an unavailable truth. */
function completeDeck(live: RuntimeTestDeck): asserts live is RuntimeTestDeck & Required<Pick<RuntimeTestDeck, "advance" | "flipTo" | "dial" | "strip" | "failRun" | "disconnect">> {
  if (live.advance === undefined || live.flipTo === undefined || live.dial === undefined || live.strip === undefined || live.failRun === undefined || live.disconnect === undefined) throw new Error("The installed public test deck lacks required whole-deck observation capabilities.");
}
/** For synthetic trusted fixtures only, take the same complete snapshot the sealed facade supplies. */
async function capture(loaded: LoadedDeck, live: RuntimeTestDeck): Promise<Snapshot> {
  if (live.evidence !== undefined) {
    const result = parseSnapshot(await live.evidence());
    if (result.pictures === undefined) throw new Error("Whole-deck observations require complete key/dial/strip evidence.");
    return result;
  }
  completeDeck(live);
  const raw = Array.from({ length: PAGE.rows * PAGE.columns }, (_, index) => live.key(Math.floor(index / PAGE.columns), index % PAGE.columns));
  const control = (key: RuntimeShown) => ({ texts: [...key.texts], shows: key.shows === null ? null : { projection: projectionJson(loaded.projectTree(key.shows)) } });
  return parseSnapshot({ page: live.page, logged: [...(live.logged ?? [])], keys: raw.map(control), fired: live.fired.map(firedJson), controls: { dials: Array.from({ length: 6 }, (_, index) => control(live.dial(index + 1))), strip: control(live.strip) }, pictures: { keys: raw.map((key) => pictureEvidence(key.shows)), dials: Array.from({ length: 6 }, (_, index) => pictureEvidence(live.dial(index + 1).shows)), strip: pictureEvidence(live.strip.shows) } });
}

/** Observe every supported part or fail the whole admission; bad data/schema/transport never becomes unobserved coverage. */
export async function observeWholeDeck(loaded: LoadedDeck, admitted: WholeDeckMappingAdmission, runner: { readonly broken?: string | undefined } = {}): Promise<WholeDeckObservations> {
  return observeNumberedQuestions(loaded, admitted, runner, Array.from({ length: 23 }, (_, index) => index + 1));
}

/**
 * Observe only the named questions, each exactly as {@link observeWholeDeck}
 * does, for a unit test whose defect lives in a few questions. It returns the
 * bare questions, never the corpus type, so a partial observation cannot be
 * mistaken for the complete corpus that scoring and publication require.
 */
export async function observeWholeDeckQuestions(loaded: LoadedDeck, admitted: WholeDeckMappingAdmission, ids: readonly string[]): Promise<readonly WholeDeckQuestionObservation[]> {
  const numbers = ids.map((id) => {
    const number = /^RT(\d{2})$/.exec(id)?.[1];
    if (number === undefined || Number(number) < 1 || Number(number) > 23) throw new Error(`Unknown whole-deck question ${id}.`);
    return Number(number);
  });
  if (new Set(numbers).size !== numbers.length) throw new Error("Each whole-deck question can be observed once.");
  return (await observeNumberedQuestions(loaded, admitted, {}, numbers)).questions;
}

/** The shared walk: the listed question numbers, in order, each on its own fresh deck. */
async function observeNumberedQuestions(loaded: LoadedDeck, admitted: WholeDeckMappingAdmission, runner: { readonly broken?: string | undefined }, numbers: readonly number[]): Promise<WholeDeckObservations> {
  const { sha256: mappingSha256 } = admitted;
  if (createHash("sha256").update(admitted.bytes).digest("hex") !== mappingSha256) throw new Error("The admitted whole-deck mapping digest changed before observation.");
  const mapping = validateWholeDeckMapping(JSON.parse(admitted.bytes), loaded.sources, admitted.inspections);
  if (!isDeepStrictEqual(mapping, admitted.mapping)) throw new Error("The admitted mapped data changed before observation.");
  if (!/^[a-f0-9]{64}$/.test(mappingSha256)) throw new Error("Observations require the admitted mapping digest.");
  const sources = new Map(loaded.sources.map((source) => [source.name, source]));
  if (sources.size !== loaded.sources.length) throw new Error("Loaded source identities must be unique.");
  for (const mapped of mapping.sources) {
    const actual = sources.get(mapped.name);
    if (actual === undefined || !isDeepStrictEqual(actual.shape, mapped.shape)) throw new Error("Loaded source identity changed after mapping admission.");
  }
  const questions: WholeDeckQuestionObservation[] = [];
  for (const number of numbers) {
    const id = `RT${String(number).padStart(2, "0")}`;
    const at = number === 13 ? "2026-11-02T13:35:00" : number === 14 ? "2026-11-02T11:27:00" : number === 21 ? "2026-11-07T10:00:00" : "2026-11-02T10:40:00";
    const startedAt = new Date(`${at}+14:00`);
    let elapsed = 0;
    const live = await loaded.startDeck(loaded.deck, { at });
    completeDeck(live);
    const traces: WholeDeckTrace[] = [{ event: { op: "start", at }, snapshot: await capture(loaded, live) }];
    const record = async (event: WholeDeckEvent): Promise<void> => {
      if (runner.broken !== undefined) throw new Error(runner.broken);
      traces.push({ event, snapshot: await capture(loaded, live) });
    };
    const actualSource = (source: MappedSource): RuntimeSource => {
      const actual = sources.get(source.name);
      if (actual === undefined) throw new Error("Mapped source is no longer loaded.");
      return actual;
    };
    const serve = async (source: MappedSource, variant: string): Promise<void> => {
      const report = source.variants[variant];
      if (report === undefined) throw new Error(`Missing mapped ${source.family}.${variant} report.`);
      const value = mappedWholeDeckReport(source, variant, { start: startedAt, report: new Date(startedAt.getTime() + elapsed) });
      if (source.keep === null) {
        await live.serve(actualSource(source), value);
        await record({ op: "serve", source: source.name, family: source.family, variant, value });
      } else {
        if (!Array.isArray(value)) throw new Error("A feed report must list its actual emitted events.");
        for (const event of value) {
          await live.emit(actualSource(source), event);
          await record({ op: "emit", source: source.name, family: source.family, variant, value: event });
        }
      }
    };
    const refresh = async (reason: string): Promise<void> => {
      // Public replug queues reports/reconnects and resends, without advancing
      // the clock or dropping owner state. It is used only for a setup's
      // explicit refresh, retaining every source's current report/failure.
      await live.replug();
      await record({ op: "refresh", reason });
    };
    const fail = async (family: string, message: string, first = false): Promise<void> => {
      const members = mapping.sources.filter((source) => source.purpose === "app" && source.family === family);
      for (const source of members) {
        if (source.keep === null) await live.fail(actualSource(source), message);
        else await live.disconnect(actualSource(source));
        await record({ op: source.keep === null ? "fail" : "disconnect", source: source.name, message });
      }
      // A first open fetch is answered by fail itself. For a later polled
      // refresh, keep any failed feeds disconnected after refreshing polls.
      if (!first && members.some((source) => source.keep === null)) {
        await refresh(`${family}: deliver the setup's next failed refresh, preserving clock and UI`);
        for (const source of members.filter((member) => member.keep !== null)) {
          await live.disconnect(actualSource(source));
          await record({ op: "disconnect", source: source.name, message });
        }
      }
    };
    const reportFamily = async (family: string, variant: string): Promise<void> => {
      for (const source of mapping.sources.filter((member) => member.purpose === "app" && member.family === family)) await serve(source, variant);
    };
    const tap = async (row: number, column: number): Promise<void> => { await live.key(row, column).tap(); await record({ op: "tap", row, column }); };
    const hold = async (row: number, column: number): Promise<void> => { await live.key(row, column).hold(); elapsed += HOLD_MS; await record({ op: "hold", row, column }); };
    const flip = async (role: "Work" | "Home"): Promise<void> => { const page = mapping.pages[role]; await live.flipTo(page); await record({ op: "flipTo", page }); };
    const advance = async (ms: number): Promise<void> => { await live.advance(ms); elapsed += ms; await record({ op: "advance", ms }); };
    const dialPress = async (dial: number): Promise<void> => { await live.dial(dial).press(); await record({ op: "dialPress", number: dial }); };
    const dialHold = async (dial: number): Promise<void> => { await live.dial(dial).hold(); elapsed += HOLD_MS; await record({ op: "dialHold", number: dial }); };
    const turn = async (dial: number, ticks: number): Promise<void> => { await live.dial(dial).turn(ticks); await record({ op: "dialTurn", number: dial, ticks }); };
    if (number !== 21 && number !== 23 && live.page !== mapping.pages.Work) await flip("Work");
    for (const source of mapping.sources) {
      // The recording world loads kept declarations once. Serving a value here
      // would invent a world write; only the deck's own expected changes may write it.
      if (source.kind === "kept") continue;
      if (number === 23 && source.family === "omnifocus") continue;
      // Owned records start once. App refreshes and clock movement must not
      // settle their pending expectations or replace meaningful timer data.
      const variant = source.purpose !== "app" ? "Normal" : number === 5 && source.family === "audio" ? "Live" : number === 9 && source.family === "audio" ? "No AirPods" : number === 11 && source.family === "claude" ? "Busy" : number === 17 && source.family === "govee" ? "Focus on" : number === 18 && source.family === "govee" ? "Key lights apart" : number === 20 && source.family === "audio" ? "On AirPods" : number === 21 && source.family === "calendar" ? "Empty day" : number === 22 && source.family === "music" ? "Long title" : "Normal";
      await serve(source, variant);
    }
    const parts: WholeDeckObservedPart[] = [];
    const show = (targets: readonly string[], reason: string | null = null): void => {
      const spec = WHOLE_DECK_PARTS.find((part) => part.question === id && part.kind === "shows" && part.ordinal === parts.filter((part) => part.kind === "shows").length + 1);
      if (spec === undefined) throw new Error(`Unexpected picture part in ${id}.`);
      parts.push({ ...spec, status: reason === null ? "observed" : "unobserved", reason, trace: traces.length - 1, targets, dispatches: [] });
    };
    const fires = (since = 0, until = live.fired.length): void => {
      const spec = WHOLE_DECK_PARTS.find((part) => part.question === id && part.kind === "fires");
      if (spec === undefined) throw new Error(`Unexpected dispatch part in ${id}.`);
      parts.push({ ...spec, status: spec.worldLimited ? "unobserved" : "observed", reason: spec.worldLimited ? "Recorded dispatches are retained below; autonomous/nested world effects are unobserved because RecordingWorld never runs action bodies." : null, trace: traces.length - 1, targets: [], dispatches: live.fired.slice(since, until).map(firedJson) });
    };
    switch (number) {
      case 1:
        show(["Work key 0,0"]); await hold(0, 0); show(["Work key 0,0"]); fires(); break;
      case 2:
        await fail("claude", "cannot read ~/.claude/deck/sessions"); show(["Work key 0,1"]); break;
      case 3:
        await tap(0, 5); show(["Work row 1"]); await tap(1, 0); show(["Work row 1"]); await tap(1, 1); show(["Work row 1"]); fires(); break;
      case 4:
        await tap(0, 5); await fail("omnifocus", "OmniFocus is not running"); show(["Work row 1"]);
        await reportFamily("omnifocus", "Recovers"); await refresh("OmniFocus Recovers: explicit next refresh within the open row, with no elapsed clock time"); show(["Work row 1"]); break;
      case 5:
        await tap(3, 4); show(["Work key 2,0"]); await tap(2, 8); show(["Work key 2,0"]); fires(); break;
      case 6:
        await dialPress(3); await turn(3, 3); show(["dial 3", "strip overlay"]); fires(); break;
      case 7:
        await flip("Home"); await tap(3, 1); await flip("Work"); show(["Work key 1,0"]); await tap(1, 0); fires(); break;
      case 8:
        await fail("govee", "Govee API 429: rate limit exceeded"); await flip("Home"); show(["Home key 0,6"]); await flip("Work"); show(["Work key 3,8"]); break;
      case 9:
        await dialHold(1); show(["dial 1", "strip overlay"]); fires(); break;
      case 10: {
        await flip("Home"); const before = live.fired.length; await tap(0, 3); show(["Home key 0,3"]);
        const emitted = live.fired.slice(before);
        let unavailable = emitted.length === 0 ? "No floor-toggle dispatch was emitted, so the failRun-dependent picture is unobserved; this retained snapshot shows only the next Normal source report." : null;
        // The existing failRun API identifies a dispatched run by action
        // name. Every run emitted by this one tap is failed explicitly;
        // no guessed action name or unexecuted body supplies the truth.
        for (const action of emitted) {
          try {
            await live.failRun({ actionName: action.action }, "Govee API 400: device not responding");
            await record({ op: "failRun", action: action.action, message: "Govee API 400: device not responding", outcome: "injected", error: null });
          } catch (error: unknown) {
            const message = error instanceof Error ? error.message : String(error);
            if (runner.broken !== undefined || message !== `No run of ${action.action} is open to fail.`) throw error;
            unavailable = "The emitted floor-toggle run was not open to fail (settled or superseded); its failure-dependent picture is unobserved. The actual request error and next-report snapshot are retained.";
            await record({ op: "failRun", action: action.action, message: "Govee API 400: device not responding", outcome: "unavailable", error: message });
          }
        }
        await reportFamily("govee", "Normal"); await refresh("RT10 next source report after the explicit failed toggle"); show(["Home key 0,3"], unavailable); fires(); break;
      }
      case 11:
        for (let column = 0; column < 5; column++) show([`Work key 0,${String(column)}`]); await tap(0, 3); fires(); break;
      case 12:
        await tap(0, 4); fires(); break;
      case 13:
        for (let column = 0; column < 4; column++) show([`Work key 3,${String(column)}`]); await tap(3, 0); fires(); break;
      case 14:
        show(["Work key 3,4", "Work row 2"]); await advance(180_000); show(["Work key 3,4", "Work row 2"]); await advance(3_900_000); show(["Work key 3,4", "Work row 2"]); fires(); break;
      case 15:
        await turn(6, -2); await dialPress(6); await advance(630_000); show(["Work key 3,5", "dial 6", "strip overlay"]); fires(); break;
      case 16: {
        await tap(3, 5); const before = live.fired.length; await advance(1_500_000); const atExpiry = live.fired.length;
        await advance(10_000); show(["Work key 3,5"]); await advance(30_000); show(["Work key 3,5"]); fires(before, atExpiry);
        const last = parts.at(-1);
        if (last === undefined || !isDeepStrictEqual(last.dispatches, live.fired.slice(before, atExpiry).map(firedJson))) throw new Error("RT16 dispatch interval changed after expiry; cannot attribute later dispatches to 11:05:00.");
        break;
      }
      case 17:
        await flip("Home"); show(["Home row 1 columns 0..5"]); show(["Home key 0,6"]); await flip("Work"); show(["Work key 3,8"]); break;
      case 18:
        await turn(4, 3); show(["dial 4", "strip overlay"]); await dialHold(4); show(["dial 4", "strip overlay"]); await turn(4, -2); show(["dial 4", "strip overlay"]); fires(); break;
      case 19: {
        await flip("Home"); await tap(1, 6); await tap(1, 6); await advance(1_680_000); show(["Home key 1,6"]);
        const beforeExpiry = live.fired.length;
        await advance(120_000); show(["Home key 1,6"]); fires(beforeExpiry); break;
      }
      case 20:
        await turn(1, 5); await dialPress(1); show(["dial 1", "strip overlay"]); await flip("Home"); show(["Home row 2 columns 0..3"]); fires(); break;
      case 21:
        show(["start page"]); show([`${live.page} clock`]); show([`${live.page} Next key`]); break;
      case 22:
        await flip("Home"); show(["Home key 2,7"]); show(["Home key 2,8"]); show(["dial 2", "strip overlay"]); break;
      case 23: {
        const wrongPage = live.page === mapping.pages.Work ? null : `The fresh deck started on ${live.page}; the Work ring is not visible in this gesture-free setup. Actual page/surfaces and dispatches are retained without repairing the subject.`;
        show(["Work key 0,5"], wrongPage); await fail("omnifocus", "OmniFocus is not running", true); show(["Work key 0,5"], wrongPage);
        await reportFamily("omnifocus", "Normal"); await refresh("RT23 next successful fetch on this same fresh, gesture-free deck"); show(["Work key 0,5"], wrongPage); fires(); break;
      }
    }
    if (!parts.some((part) => part.kind === "fires")) fires();
    if (!isDeepStrictEqual(parts.map((part) => part.id).sort(), WHOLE_DECK_PARTS.filter((part) => part.question === id).map((part) => part.id).sort())) throw new Error(`${id} did not produce every eligible part.`);
    questions.push({ id, traces, parts });
  }
  if (runner.broken !== undefined) throw new Error(runner.broken);
  return { contract: WHOLE_DECK_CONTRACT, zone: SCORING_ZONE, mappingSha256, questions };
}
