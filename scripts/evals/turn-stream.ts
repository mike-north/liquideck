/**
 * Admission for the whole stdout stream of one Claude Code print invocation.
 * Only a closed, fully accounted stream from the intended session can back a
 * gradeable snapshot. A reported error may retain coherent diagnostic accounting.
 */
import { isRecord } from "../fixtures/scenario.ts";
import { sessionProblems } from "./claude.ts";
import type { ClaudeOutput } from "./claude.ts";

/** The session identity and version established by the invocation's first init. */
interface ITurnSession {
  readonly sessionId: string;
  readonly version?: string;
}

/** A result's printable reply and measured work at that point in the stream. */
interface ITurnResult {
  readonly reply: string;
  readonly costUsd: number;
  readonly modelTurns: number;
}

/** An error can carry diagnostic evidence, but only a clean outcome authorizes publication. */
type ITurnOutcome =
  | { readonly evidence: ITurnSession & ITurnResult; readonly failure?: string }
  | { readonly failure: string; readonly evidence?: undefined };

/** The human-readable result, with the full frame as a fallback diagnostic. */
function resultReply(frame: Record<string, unknown>): string {
  return typeof frame["result"] === "string" ? frame["result"] : JSON.stringify(frame);
}

/**
 * Reduce each delivered frame once and decide admission after the child closes.
 * Cost spans resumed invocations. Model turns accumulate within an invocation
 * and restart in the next one, so only cost inherits a recorded floor.
 * @internal
 */
export function turnStream(model: string, resumedSession: string | undefined, recordedCostUsd: number): {
  readonly onLine: (text: string) => boolean;
  readonly finish: (output: ClaudeOutput) => ITurnOutcome;
} {
  let session: ITurnSession | undefined;
  let latestResult: ITurnResult | undefined;
  let endsInResult = false;
  let contradiction: string | undefined;
  let reportedFailure: string | undefined;
  let isolationRefusal: string | undefined;

  return {
    onLine(text) {
      if (text.trim() === "") {
        return true;
      }
      const frame: unknown = JSON.parse(text);
      if (!isRecord(frame) || typeof frame["type"] !== "string") {
        contradiction ??= "stdout contains a frame without a valid type";
        return true;
      }
      const { type, subtype, session_id: sessionId, is_error: isError } = frame;
      const isInit = type === "system" && subtype === "init";
      const isExplicitError = isError === true || (typeof subtype === "string" && (subtype === "error" || subtype.startsWith("error_")));
      if (isExplicitError) {
        reportedFailure ??= resultReply(frame);
      }
      if (session === undefined && !isInit) {
        contradiction ??= "stdout did not start with session init evidence";
      }
      // Passive notifications do not invalidate terminal accounting. All other frames need a result after them.
      if (type === "rate_limit_event" || (type === "system" && subtype === "status")) {
        return true;
      }
      endsInResult = type === "result";
      if (isInit) {
        const problems = sessionProblems(frame, model);
        if (problems.length > 0) {
          isolationRefusal = `stopped: the session is not the one the scenario measures:\n${problems.map((problem) => `  ${problem}`).join("\n")}`;
          return false;
        }
        const expected = session?.sessionId ?? resumedSession;
        if (typeof sessionId !== "string" || sessionId.trim() === "") {
          contradiction ??= "a session init lacks a session identity";
        } else if (expected !== undefined && sessionId !== expected) {
          contradiction ??= `session init names ${JSON.stringify(sessionId)} instead of ${JSON.stringify(expected)}`;
        } else {
          const version = frame["claude_code_version"];
          session ??= { sessionId, ...(typeof version === "string" ? { version } : {}) };
        }
      } else if (type === "result") {
        const { total_cost_usd: costUsd, num_turns: modelTurns } = frame;
        if (session === undefined || sessionId !== session.sessionId) {
          contradiction ??= "a result does not name the initialized session";
        } else if (!isExplicitError && (isError !== false || (subtype !== undefined && subtype !== "success"))) {
          contradiction ??= "a result does not report success";
        } else if (typeof costUsd !== "number" || !Number.isFinite(costUsd) || costUsd < 0 || typeof modelTurns !== "number" || !Number.isSafeInteger(modelTurns) || modelTurns < 0) {
          contradiction ??= "a result lacks valid total_cost_usd or num_turns";
        } else if (costUsd < recordedCostUsd) {
          contradiction ??= `a result reports cumulative cost US$${String(costUsd)} below the recorded US$${String(recordedCostUsd)}`;
        } else if (latestResult !== undefined && (costUsd < latestResult.costUsd || modelTurns < latestResult.modelTurns)) {
          contradiction ??= "a result reports less cumulative cost or fewer model turns than an earlier result in this invocation";
        } else {
          latestResult = { reply: resultReply(frame), costUsd, modelTurns };
        }
      }
      return true;
    },
    finish(output) {
      const { code, stderr, stdout, streamError, inputError, stopRequested } = output;
      const exit = `exit ${String(code)}`;
      if (streamError !== undefined) {
        return { failure: `the turn failed reading stdout line ${String(streamError.lineNumber)}: ${String(streamError.cause)}\n${stderr}` };
      }
      if (inputError !== undefined) {
        // An incomplete prompt can still have a startup diagnostic on stdout.
        return { failure: [`the turn failed writing its prompt (${exit}): ${inputError}`, isolationRefusal ?? stdout.trim(), stderr].filter(Boolean).join("\n") };
      }
      if (isolationRefusal !== undefined || stopRequested === true) {
        return { failure: isolationRefusal ?? `the turn was stopped (${exit}):\n${stderr}` };
      }
      const failure = reportedFailure === undefined ? undefined : `the turn reported a failure (${exit}):\n${reportedFailure}\n${stderr}`;
      if (contradiction !== undefined || session === undefined || !endsInResult || latestResult === undefined) {
        return { failure: [`the turn ended without a successful result (${exit}):`, contradiction, failure ?? stderr].filter(Boolean).join("\n") };
      }
      const evidence = { ...session, ...latestResult };
      if (failure !== undefined) {
        return { failure, evidence };
      }
      if (code !== 0) {
        return { failure: `the turn ended without a successful result (${exit}):\n${stderr}` };
      }
      return { evidence };
    },
  };
}
