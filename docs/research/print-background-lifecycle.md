# Print-mode background completion

The retained whole-deck exploratory attempt ended its print sessions with
unfinished background work. In the original transcript, the main response
at line 446 (2026-11-09T02:04:41.829Z) precedes the curator's native
`task_updated` event at line 609, with `patch.status=killed` and
`end_time=1794190481983`, by 600.154 seconds. The response at line 693
(02:19:52.015Z) precedes the designer's equivalent event at line 917
(`end_time=1794191392208`) by 600.193 seconds. The following native
`task_notification` reports `stopped`; `background_tasks_changed` then
contains an empty task list. The final result still reports success and
cumulative cost US$7.0403603. Success and an empty task list therefore do
not establish that the work finished.

The retained transcript's SHA-256 is
`8e48f4913e5eac4034a1fa11bb45b73d633a8f7351947540545be459d524ed4d`.
Its historical bytes and the original project are evidence, not repair
inputs. The run remains an incomplete, unscored exploratory outcome.

[Claude Code's print documentation](https://code.claude.com/docs/en/headless#background-tasks-at-exit)
describes waiting for background work with closed stdin and a default
600000 ms idle ceiling. The documented
[`CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS`](https://code.claude.com/docs/en/env-vars)
setting disables that ceiling when set to `0`. These are current docs,
not a historical documentation snapshot. The operator's local inspection of
the pinned 2.1.319 binary found the exact setting and print wind-down
ceiling diagnostics, corroborating applicability without executing Claude.
The [2.1.319 changelog](https://github.com/anthropics/claude-code/blob/v2.1.319/CHANGELOG.md)
does not establish when that ceiling was introduced.

The runner sets `0` only at `agentSessionEnv`, overriding inherited values.
This preserves permitted background work without changing subject prompts,
permissions, arguments, models or budgets. Generic session and
reader environments do not gain the policy. `runClaude` continues to resolve
on child close, and `turn.ts` retains every raw result event while recording
the final result's cumulative cost and freezing the project after close.
This policy removes the implicit idle cutoff; it does not promise that a
subject will finish or make every intentional cancellation an error.

The runner could identify lost-work candidates from structured
`task_updated.patch.status=killed` and `task_notification.status=stopped`
events, correlated by task/run ID with prior task lifecycle events. An empty
`background_tasks_changed.tasks` alone is insufficient, and final-text
phrases are not a lifecycle protocol. Those events alone do not distinguish
intentional cancellation from idle-ceiling termination. No automatic failure
classification is added without a contract for that distinction. On any
future diagnostic failure, the complete raw transcript, final cumulative
cost and frozen source-end must still be retained.

Offline Vitest tests use synthetic credentials, a fake `claude` subprocess
and mocked turn launches. The planted negative emits parent success,
background killed/stopped events and an empty task list without a finished
artifact; the wait-policy cases produce the artifact before process
completion. Controls cover normal background completion and no background
tasks. Tests preserve literal closed-stdin bytes and argv, reject inherited
positive/default ceiling restoration, preserve intermediate and final costs,
and check sentence two resumes the same session and freezes the finished
project. They prove the runner boundary and deterministic fake behavior,
not an actual live 2.1.319 model reproduction. No model or reader call is
needed for these checks.
