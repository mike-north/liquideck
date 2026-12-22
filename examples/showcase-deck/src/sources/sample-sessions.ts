/**
 * Made-up sessions, so the deck has something to show with nothing installed:
 * five sessions that work, stop for different reasons, and carry on when they
 * are answered. The story starts when the deck does.
 */
import type { HookRecord } from "./hook-records.js";

/** A record a session sent, and when. */
export interface Sent {
  readonly session: string;
  /** Names this one record, so an answer can say what it answers. */
  readonly ask: string;
  readonly at: Date;
  readonly record: HookRecord;
}

/** An answer from the deck: to which record, and what. */
export interface Answer {
  readonly session: string;
  readonly ask: string;
  readonly choice: string;
}

const working = (prompt: string): HookRecord => ({ hook_event_name: "UserPromptSubmit", prompt });
const runs = (command: string): HookRecord => ({ hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command } });
const stopped = (message: string): HookRecord => ({ hook_event_name: "Stop", last_assistant_message: message, background_tasks: [] });
const asks = (question: string, options: Readonly<Record<string, string>>): HookRecord => ({
  hook_event_name: "PermissionRequest",
  tool_name: "AskUserQuestion",
  tool_input: { questions: [{ question, multiSelect: false, options: Object.entries(options).map(([label, description]) => ({ label, description })) }] },
});

/** The story: seconds after the deck starts, the session, and its record. A negative time is before the start. */
const STORY: readonly (readonly [seconds: number, session: string, record: HookRecord])[] = [
  [-1500, "docs-site", stopped("The search page is rewritten and every link resolves.")],
  [-840, "web-app", working("Move the settings page to the new form components")],
  [-600, "billing", working("Find why invoices round differently in the export")],
  [-300, "mobile", working("Add offline drafts")],
  [-120, "infra", working("Upgrade the staging database")],
  [6, "infra", runs("pnpm db:migrate --env staging")],
  [20, "mobile", asks("Where should drafts live while the phone is offline?", { SQLite: "survives a restart, one more dependency.", Files: "survives a restart, slower to search.", Memory: "lost when the app closes." })],
  [45, "billing", { hook_event_name: "StopFailure", error: "rate_limit", last_assistant_message: "API Error: Rate limit reached" }],
  [70, "docs-site", runs("find content -name '*.md' -newer .last-publish -print0 | xargs -0 node scripts/publish.js --bucket docs-production --region us-west-2 --invalidate-cache --delete-missing --concurrency 8 && touch .last-publish")],
  [90, "web-app", stopped("The settings page uses the new components.\n\nShould I delete the old form code too?")],
];

/** How long an answered session works before it finishes. */
const WORKS_FOR_MS = 40_000;

/** Every record sent by `now`, oldest first, for a story that began at `started`. */
export function sentBy(now: Date, started: Date): readonly Sent[] {
  return STORY.map(([seconds, session, record], index) => ({ session, ask: `sample-${String(index)}`, at: new Date(started.getTime() + seconds * 1000), record })).filter(({ at }) => at <= now);
}

/** The latest record of each session, the sessions in the order they first appeared. */
export function latest(sent: readonly Sent[]): readonly Sent[] {
  const bySession = new Map<string, Sent>();
  for (const each of sent) bySession.set(each.session, each);
  return [...bySession.values()];
}

/**
 * What an answered session sends next: it works, then finishes.
 *
 * @throws Error when the session has moved on from what was answered, so an
 * answer never reaches a request the user did not see.
 */
export function reply(sent: readonly Sent[], { session, ask, choice }: Answer, now: Date): readonly Sent[] {
  const current = latest(sent).find((each) => each.session === session);
  if (current?.ask !== ask) throw new Error(`${session} is no longer asking that.`);
  return [
    { session, ask: `${ask}-working`, at: now, record: working(`Carrying on: ${choice}`) },
    { session, ask: `${ask}-done`, at: new Date(now.getTime() + WORKS_FOR_MS), record: stopped(choice === "deny" ? "Stopped there, as you asked." : "Finished, and the tests pass.") },
  ];
}
