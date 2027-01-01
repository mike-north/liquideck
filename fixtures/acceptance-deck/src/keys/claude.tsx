/**
 * The Claude Code keys: four session keys in need order, and all of Claude.
 *
 * A session key is a ring in its state's colour with the minutes it has
 * waited inside; allow and asks breathe. A tap jumps to the session; a hold
 * says "seen it", which stops the breathing at a glow of 0.3 until the
 * session's state changes. Stale: the name, wait and state scroll with the stale marker.
 */
import { Ring, Words, key, type Color, type View } from "@liquideck/core";
import { PALETTE, waited } from "./look.js";
import { NEEDS_ME, claude, focusSession, frontGhostty, type ClaudeState } from "../sources/claude.js";
import { roles } from "../roles.js";
import { claudeSeen } from "../state/claude-seen.js";

const STATES: Readonly<Record<ClaudeState, { readonly word: string; readonly color: Color; readonly glow: number; readonly breathe: number | undefined }>> = {
  allow: { word: "allow?", color: PALETTE.orange, glow: 1, breathe: 800 },
  asks: { word: "asks", color: PALETTE.blue, glow: 1, breathe: 1600 },
  failed: { word: "failed", color: PALETTE.red, glow: 1, breathe: undefined },
  done: { word: "done", color: PALETTE.green, glow: 1, breathe: undefined },
  working: { word: "working", color: PALETTE.grey, glow: 0, breathe: undefined },
};

const waiting = <Ring color={PALETTE.grey} text="…" glow={0} />;

const needsMe = (state: ClaudeState) => NEEDS_ME.includes(state);

/** What a session key reads: every session (to count the overflow), its own, and the time. */
const readSessions = (view: View, index: number) => {
  const { value, stale } = view.data(claude);
  return { sessions: value?.sessions, session: value?.sessions[index], stale, seen: view.state(claudeSeen), now: view.now };
};

export function sessionKey(index: 0 | 1 | 2 | 3) {
  return key({
    read: (view) => readSessions(view, index),
    role: ({ session }) => (session && needsMe(session.state) ? roles.claudeNeedsMe : roles.claude),
    show: ({ sessions, session, stale, seen, now }) => {
      if (sessions === undefined) return waiting;
      if (index === 3 && sessions.length > 4) return <Ring color={PALETTE.grey} text={`+${String(sessions.length - 3)}`} label={stale ? "more\nstale" : "more"} glow={1} />;
      if (session === undefined) return null;
      const { word, color, glow, breathe } = STATES[session.state];
      const isSeen = seen[session.id] === session.state;
      if (stale) return <Words text={`${session.name} ${session.state === "working" ? "…" : waited(session.since, now)} ${word} stale`} color={color} scroll />;
      return (
        <Ring
          color={color}
          text={session.state === "working" ? "…" : waited(session.since, now)}
          label={`${session.name.slice(0, 10)}\n${word}`}
          glow={isSeen ? 0.3 : glow}
          breathe={isSeen ? undefined : breathe}
        />
      );
    },
    tap: ({ session }) => session && focusSession(session.id),
    hold: ({ session }) => session && claudeSeen.see({ id: session.id, state: session.state }),
  });
}

/** All of Claude on one key: how many sessions need me, a tap jumping to the one waiting longest. A factory, since it sits on two pages. */
export const allClaude = () => key({
  read: (view) => {
    const { value, stale } = view.data(claude);
    const needing = value?.sessions.filter((session) => needsMe(session.state));
    return { needing, longest: needing?.toSorted((a, b) => a.since.getTime() - b.since.getTime())[0], mark: stale ? "\nstale" : "" };
  },
  role: roles.claude,
  show: ({ needing, mark }) => {
    if (needing === undefined) return waiting;
    return needing.length > 0 ? (
      <Ring color={PALETTE.claude} text={String(needing.length)} label={`claude${mark}`} glow={1} />
    ) : (
      <Ring color={PALETTE.claude} text="✓" label={`all quiet${mark}`} glow={0} />
    );
  },
  tap: ({ longest }) => (longest === undefined ? frontGhostty() : focusSession(longest.id)),
});
