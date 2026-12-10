/**
 * Evaluating `animate` nodes against the deck clock: where an animation is
 * at a moment, and whether a tree is moving.
 *
 * An animation is data in the tree (./tree.ts, `AnimateNode`); only the
 * root evaluates it, with one `now` for the whole deck, so every animation
 * is in phase with the clock. The rules:
 *
 * - **Start.** `start` is snapped to the beat unless it is exact (the parts
 *   snap it already; snapping again changes nothing).
 * - **Periodic** (`period`): it runs from its first end to its second and
 *   back once a period, counted from `start`, or from the clock's zero when
 *   there is none. Before `start` it holds its first end. `dwell` holds each
 *   end within the period; only the remaining travel is eased and moving.
 * - **One-shot** (`duration`): it holds its first end until `start`, moves
 *   over `duration`, then holds its second end. With no `start` it never
 *   starts.
 * - With neither, it holds its first end.
 */
import { FRAME_MS, snapToBeat } from "../clock.js";
import type { AnimateNode, Easing, Node } from "./tree.js";

/**
 * Where an animation is at a moment.
 */
export interface Progress {
  /** How far from its first end to its second, eased: 0 at the first, 1 at the second. */
  readonly at: number;
  /** Whether it is moving at that moment, rather than holding an end. */
  readonly moving: boolean;
}

/** Each easing, as a function from linear progress to eased progress, both 0–1. */
const EASINGS: Readonly<Record<Easing, (t: number) => number>> = {
  linear: (t) => t,
  in: (t) => t * t * t,
  out: (t) => 1 - (1 - t) ** 3,
  "in-out": (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
  sine: (t) => (1 - Math.cos(Math.PI * t)) / 2,
};

/**
 * The hold within each half of a positive period. Invalid holds count as
 * zero; a hold consuming the half leaves a jump between the two ends.
 * This rule is shared by posing and waking so a sleeping surface cannot
 * miss either resumed travel or a jump with no travel.
 *
 * @param node - The periodic animation.
 * @returns Its finite, non-negative hold, at most half its period.
 */
function dwellOf(node: AnimateNode): number {
  const dwell = node.dwell ?? 0;
  return Number.isFinite(dwell) && dwell > 0
    ? Math.min(dwell, (node.period ?? 0) / 2)
    : 0;
}

/** Drawing and wake-up scheduling hold each end from the start of its half-period until travel resumes. */
function heldEnd(phase: number, half: number, dwell: number): 0 | 1 | undefined {
  if (phase < dwell) {
    return 0;
  }
  return phase >= half && phase < half + dwell ? 1 : undefined;
}

/**
 * Where an animation is at a moment.
 *
 * @param node - The `animate` node.
 * @param now - The deck clock.
 * @returns Its eased progress between its ends, and whether it is moving.
 */
export function progressAt(node: AnimateNode, now: Date): Progress {
  const ease = EASINGS[node.easing ?? "linear"];
  const start = node.start === undefined ? undefined : snapToBeat(node.start).getTime();
  const time = now.getTime();
  if (node.period !== undefined && node.period > 0) {
    const origin = start ?? 0;
    if (time < origin) return { at: 0, moving: false };
    const phase = (time - origin) % node.period;
    const half = node.period / 2;
    const dwell = dwellOf(node);
    const held = heldEnd(phase, half, dwell);
    if (held !== undefined) {
      return { at: held, moving: false };
    }
    const travel = half - dwell;
    return {
      at: ease(
        phase < half
          ? (phase - dwell) / travel
          : (node.period - phase) / travel,
      ),
      moving: true,
    };
  }
  if (node.duration !== undefined && start !== undefined) {
    if (time < start) return { at: 0, moving: false };
    if (node.duration <= 0 || time >= start + node.duration) return { at: 1, moving: false };
    return { at: ease((time - start) / node.duration), moving: true };
  }
  return { at: 0, moving: false };
}

/**
 * Whether a tree holds an `animate` node that is moving at a moment: what
 * decides that a control is drawn on the frame tick.
 *
 * @param tree - A finished tree, or `null`.
 * @param now - The deck clock.
 * @returns True when some animation in it is moving.
 */
export function isMoving(tree: Node | null, now: Date): boolean {
  if (tree === null) return false;
  if (tree.type === "animate" && progressAt(tree, now).moving) return true;
  return (tree.children ?? []).some((child) => typeof child !== "string" && isMoving(child, now));
}

/**
 * The earliest moment after `now` when an animation holding an end needs
 * drawing: a one-shot's start (including a zero-length jump), a periodic
 * animation's first travel, or the end of either dwell. A dwell filling
 * each half still wakes for its jumps, though it never moves. An
 * animation already moving, or one that never starts, has no such moment.
 * Periodic dwell wake-ups round up to the frame grid, so even sub-frame
 * dwell periods cannot exceed the animation rate. Starts without a dwell
 * retain their snapped or exact moment, including one-shot starts.
 *
 * @param tree - A finished tree, or `null`.
 * @param now - The deck clock.
 * @returns The moment in milliseconds since the epoch, or `undefined` when no held animation needs drawing later.
 */
export function nextMotionStart(
  tree: Node | null,
  now: Date,
): number | undefined {
  if (tree === null) return undefined;
  let next: number | undefined;
  if (tree.type === "animate") {
    const time = now.getTime();
    const start =
      tree.start === undefined ? undefined : snapToBeat(tree.start).getTime();
    if (tree.period !== undefined && tree.period > 0) {
      const origin = start ?? 0;
      const dwell = dwellOf(tree);
      let wait: number | undefined;
      if (time < origin) {
        wait = (origin - time) + dwell;
      } else if (dwell > 0) {
        const phase = (time - origin) % tree.period;
        const half = tree.period / 2;
        const held = heldEnd(phase, half, dwell);
        if (held !== undefined) {
          wait = held === 0 ? dwell - phase : (half - phase) + dwell;
        }
      }
      if (wait !== undefined) {
        // Round before adding the epoch, where a tiny positive wait can disappear.
        next = time + Math.max(1, Math.ceil(wait));
        // Cap only this node's dwell wake-up so a child's exact start keeps its own moment.
        if (dwell > 0) next = Math.ceil(next / FRAME_MS) * FRAME_MS;
      }
    } else if (
      tree.duration !== undefined &&
      start !== undefined &&
      start > time
    ) {
      next = start;
    }
  }
  for (const child of tree.children ?? []) {
    if (typeof child === "string") continue;
    const at = nextMotionStart(child, now);
    if (at !== undefined && (next === undefined || at < next)) next = at;
  }
  return next;
}

/**
 * Where every animation in a tree rests or moves at a moment, as one string:
 * what tells a still tree whose animations have since settled elsewhere from
 * the one drawn before, though neither was moving when it was drawn.
 *
 * @param tree - A finished tree, or `null`.
 * @param now - The deck clock.
 * @returns The animations' progress in tree order; equal strings draw equal.
 */
export function poseSignature(tree: Node | null, now: Date): string {
  if (tree === null) return "";
  const own = tree.type === "animate" ? `${String(progressAt(tree, now).at)};` : "";
  return own + (tree.children ?? []).map((child) => (typeof child === "string" ? "" : poseSignature(child, now))).join("");
}
