/**
 * Claude Code: the sessions the hooks write, classified and in key order,
 * and bringing a session's terminal to the front.
 */
import { action, defineActions, defineSource, oneOf } from "@liquideck/core";
import { claudeHooks, mac } from "./clients.js";

/** What a Claude session can be doing, from what its hook last reported, in the order sessions take the keys. */
export const CLAUDE_STATES = ["allow", "asks", "failed", "done", "working"] as const;

export type ClaudeState = (typeof CLAUDE_STATES)[number];

/** The states that need Mike, in the order they take the keys. */
export const NEEDS_ME: readonly ClaudeState[] = ["allow", "asks", "failed"];

/** Classify a hook record by the ask's rules: never by a model. */
export function classify(event: string, message: string): ClaudeState {
  if (event === "permission") return "allow";
  if (event === "stop_failure") return "failed";
  if (event === "stop") return message.trimEnd().endsWith("?") ? "asks" : "done";
  return "working";
}

/** Sort sessions for the keys: by state, then the one waiting longest first. */
export function byNeed<S extends { readonly state: ClaudeState; readonly since: Date }>(sessions: readonly S[]): readonly S[] {
  const rank = (state: ClaudeState) => CLAUDE_STATES.indexOf(state);
  return [...sessions].sort((a, b) => rank(a.state) - rank(b.state) || a.since.getTime() - b.since.getTime());
}

export const claude = defineSource({
  name: "claude",
  cadenceMs: 5_000,
  shape: { sessions: [{ id: "string", name: "string", state: oneOf(...CLAUDE_STATES), since: "date" }] },
  fetch: async () => {
    const records = await claudeHooks.read("~/.claude/deck/sessions");
    const sessions = records.map(({ id, name, event, message, since }) => ({ id, name, state: classify(event, message), since }));
    return { sessions: byNeed(sessions) };
  },
});

export const { focusSession, frontGhostty } = defineActions({
  /** Bring a session's terminal to the front; Ghostty itself when the pane can't be targeted. */
  focusSession: action((id: string) => mac.focusTerminal(id)),
  frontGhostty: action(() => mac.open("com.mitchellh.ghostty")),
});
