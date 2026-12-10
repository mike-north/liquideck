/**
 * The deck's one clock, on a beat.
 *
 * Everything that happens at a moment snaps to the beat, so things meant to
 * happen together do. The beat a moment *is in* and the beat a moment is
 * *scheduled for* are snapped differently:
 *
 * - What is read (a view's `now`, a message's `now`, a run's `now`, an
 *   event's arrival) is the beat at or before the clock: the beat the clock
 *   is in. A view never reads a moment that has not come.
 * - What is scheduled (an expiry, an action's `after`, an animation's
 *   start) is the beat at or after the moment asked for: nothing happens
 *   before the moment it was asked for.
 *
 * A moment made with {@link exact} is the one opt-out from scheduling's snap.
 *
 * This module is a leaf: the drawing half imports it, so it imports nothing.
 */

/**
 * The beat, in milliseconds: when things happen. Delays, expiries, an
 * action's `after` and an animation's start all snap to it, so things
 * meant to happen together do. Set here, once.
 *
 * @public
 */
export const BEAT_MS = 125;

/**
 * The frame tick: how often a surface draws while an `animate` node is
 * moving, in milliseconds (16 frames a second), which divides the beat so
 * every beat falls on a frame. Only controls whose tree is moving are drawn
 * on the tick, and an image is sent only when a tree changed. The frames
 * keep to the image budget, `IMAGES_PER_SECOND`: at most
 * `IMAGES_PER_SECOND / 16` moving trees are drawn a frame, and beyond that
 * they move on the beat instead. The Phase 1 animation finding saw all 36
 * keys keep up only at about 15 frames a second, so 16 is a rate for the
 * few keys that move, not for the whole deck. The device check
 * (`findings/08-device-checks.md`, check 2) kept this rate on a Stream Deck
 * + XL with 33 keys, or 27 keys and 6 slices, moving: 521 to 524 images a
 * second with no backlog, every control seen changing about 18 times a
 * second. With all 42 controls moving, realistic images at 20 frames a second and up built a
 * backlog, so the rate is not raised.
 *
 * @public
 */
export const FRAME_MS = 62.5;

declare const exactBrand: unique symbol;

/**
 * A moment that is not snapped to the beat: the explicit opt-out, for an
 * expiry or an animation's start.
 *
 * @public
 */
export type ExactMoment = Date & { readonly [exactBrand]: true };

/** The moments made by {@link exact}: marked by identity, so a copy of one is an ordinary, snapped moment. */
const exactMoments = new WeakSet<Date>();

/**
 * Mark a moment as exact, so it is used as it is rather than snapped to the
 * beat.
 *
 * @param moment - The moment, which is copied, not changed.
 * @returns A new moment at the same time, marked exact.
 *
 * @public
 */
export function exact(moment: Date): ExactMoment {
  const marked = new Date(moment.getTime());
  exactMoments.add(marked);
  return marked as ExactMoment;
}

/**
 * Whether a moment was made by {@link exact}.
 *
 * @param moment - Any moment.
 * @returns True only for the very object `exact` returned.
 */
export function isExact(moment: Date): moment is ExactMoment {
  return exactMoments.has(moment);
}

/**
 * The beat a scheduled moment happens on: the beat at or after it, counted
 * from the clock's zero (the Unix epoch, which is on a beat). An exact
 * moment is returned as it is.
 *
 * @param moment - The moment asked for.
 * @returns The moment it happens: the same object when exact, otherwise a
 * new `Date` on the beat.
 */
export function snapToBeat(moment: Date): Date {
  if (isExact(moment)) return moment;
  return new Date(beatAtOrAfter(moment.getTime()));
}

/**
 * The beat at or after a time, in milliseconds since the epoch: when
 * something asked for at that time happens.
 *
 * @param ms - A time in milliseconds since the epoch.
 * @returns The first multiple of {@link BEAT_MS} that is not before it.
 */
export function beatAtOrAfter(ms: number): number {
  return Math.ceil(ms / BEAT_MS) * BEAT_MS;
}

/**
 * The beat at or before a time, in milliseconds since the epoch: the beat
 * the time is in, which is what a view reads as `now`.
 *
 * @param ms - A time in milliseconds since the epoch.
 * @returns The last multiple of {@link BEAT_MS} that is not after it.
 */
export function beatAtOrBefore(ms: number): number {
  return Math.floor(ms / BEAT_MS) * BEAT_MS;
}

/** The earlier of two optional moments; `undefined` when neither is set. */
export function earliest(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  return b === undefined || a <= b ? a : b;
}
