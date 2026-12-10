/**
 * Command-line entry point for one turn of the user's agent.
 *
 * Usage: `node scripts/evals/turn.ts <run-dir> "<what the user says>"`, or
 * `node scripts/evals/turn.ts <run-dir> --sentence <n>` to send the
 * scenario's `n`th sentence (from 1) word for word, which is how a sentence
 * kept in a file, such as the whole-deck ask, is sent.
 *
 * Sends the line to the agent's session in the run's project (starting the
 * session on the first turn, resuming it after), appends every message to
 * the run's `transcript.jsonl`, records the session's cost so far and the
 * turn's duration in `run.json`, and prints the agent's reply for the
 * supervisor to answer as the persona. The session runs under the run's own configuration
 * directory, on the model the scenario names, so the shell must hold a
 * credential (see `claude.ts`). On the first message the session is checked
 * for anything loaded besides deck-kit and Claude Code's own, and for a model
 * other than the scenario's; if either is found, the turn is stopped before
 * the agent does any work. Its shell commands run in Claude Code's sandbox
 * (see `session-sandbox.ts`); a session whose sandbox cannot start exits
 * before the turn. The stream must establish the intended session and account
 * for all of its work before a successful reply can be published. Stdout
 * remains in the transcript for diagnosis. A turn starts
 * from the prepared project or a snapshot from the last clean recorded turn.
 * Once a child starts, only clean evidence publication releases its claim on the run.
 */
import { appendFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { agentArgs, agentSessionEnv, runClaude } from "./claude.ts";
import { readRunRecord, runPaths, writeRunRecord } from "./run-dir.ts";
import type { RunPaths, TurnRecord } from "./run-dir.ts";
import { readAgentScenario } from "./scenario.ts";
import { agentSettings, sandboxPlaces } from "./session-sandbox.ts";
import { assertPreparedSubject, assertRecordedSubject, freezeSubject, TURN_RECOVERY, withTurnClaim } from "./subject-end.ts";
import type { TurnClaim } from "./subject-end.ts";
import { turnStream } from "./turn-stream.ts";

/** Report the command's required arguments with its usage exit status. */
function reportUsage(): void {
  console.error('usage: node scripts/evals/turn.ts <run-dir> "<what the user says>" | --sentence <n, from 1>');
  process.exitCode = 2;
}

/** An admitted turn spends the run on any failure, even when its project appears unchanged. */
function reportFailedTurn(diagnostic: string): void {
  console.error(`${diagnostic}\n${TURN_RECOVERY}`);
  process.exitCode = 1;
}

/** Admit against the record read under the claim and release it after clean publication. */
async function runTurn(paths: RunPaths, said: string | undefined, sentence: string | undefined, claim: TurnClaim): Promise<void> {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const record = await readRunRecord(paths);
  const scenario = await readAgentScenario(join(root, "scenarios", record.scenario));
  const line = sentence === undefined ? said : scenario.sentences[Number(sentence) - 1];
  if (line === undefined || line === "") {
    reportUsage();
    return;
  }
  if (record.turns.length === 0 && record.subjectEnd === undefined) {
    await assertPreparedSubject(paths, record);
  } else {
    await assertRecordedSubject(paths, record);
    if (typeof record.sessionId !== "string" || record.sessionId.trim() === "") {
      throw new Error(`The recorded turns lack a session identity to resume. ${TURN_RECOVERY}`);
    }
  }
  const { model } = scenario;
  const startedAt = new Date();
  // An older record may already include an underreported cost. Keep the highest known total.
  const before = record.turns.reduce((highest, turn) => Math.max(highest, turn.costUsd), 0);
  const stream = turnStream(model, record.sessionId, before);
  const env = agentSessionEnv(paths);
  // The temporary root is under /tmp, which the system may have emptied since the run was prepared.
  await mkdir(paths.agentTmp, { recursive: true, mode: 0o700 });
  const settings = agentSettings(await sandboxPlaces(paths));
  const args = agentArgs(paths, model, record.sessionId, settings);
  const output = await runClaude(args, {
    cwd: paths.project,
    env,
    input: line,
    onSpawn: claim.markSpawned,
    onLine: stream.onLine,
  });
  const endedMs = Date.now();
  await appendFile(paths.transcript, output.stdout.endsWith("\n") || output.stdout === "" ? output.stdout : `${output.stdout}\n`);
  const { evidence, failure } = stream.finish(output);
  if (evidence === undefined) {
    reportFailedTurn(failure);
    return;
  }
  const { sessionId, version, costUsd, modelTurns, reply } = evidence;
  const turn: TurnRecord = { line, startedAt: startedAt.toISOString(), durationMs: endedMs - startedAt.getTime(), costUsd, modelTurns, isError: failure !== undefined };
  const next = {
    ...record,
    sessionId,
    ...(record.claudeCodeVersion === undefined && version !== undefined ? { claudeCodeVersion: version } : {}),
    model: record.model ?? model,
    turns: [...record.turns, turn],
  };
  if (failure !== undefined) {
    await writeRunRecord(paths, next);
    reportFailedTurn(failure);
    return;
  }
  const subjectEnd = await freezeSubject(paths, new Date(endedMs).toISOString());
  const turnNumber = next.turns.length;
  await writeRunRecord(paths, { ...next, subjectEnd: { ...subjectEnd, turnNumber } });
  await claim.release();
  console.log(reply);
  console.error(
    `turn ${String(turnNumber)}: ${String(turn.modelTurns)} model turns, ${(turn.durationMs / 60_000).toFixed(1)} min, US$${(turn.costUsd - before).toFixed(2)} (US$${turn.costUsd.toFixed(2)} so far)`,
  );
}

const { values, positionals } = parseArgs({ allowPositionals: true, options: { sentence: { type: "string" } } });
const [dir, said] = positionals;
if (dir === undefined || (values.sentence !== undefined && said !== undefined)) {
  reportUsage();
} else {
  const paths = runPaths(dir);
  await withTurnClaim(paths, (claim) => runTurn(paths, said, values.sentence, claim));
}
