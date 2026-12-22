/** A hand-driven Timer must keep elapsed readings monotonic and publish each callback's due time first. */
import { expect, it } from "vitest";

import { FAKE_TIME_START, fakeTime } from "./fake-time.js";

it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])("refuses an invalid clock advance of %s without moving time", (ms) => {
  const time = fakeTime();
  expect(() => { time.advance(ms); }).toThrow(RangeError);
  expect(time.timer.elapsed()).toBe(FAKE_TIME_START);
});

it("keeps a callback's nested positive advance when the outer advance returns", () => {
  const time = fakeTime();
  time.timer.schedule(() => { time.advance(100); }, 5);
  time.advance(10);
  expect(time.timer.elapsed()).toBe(FAKE_TIME_START + 105);
});

it("runs uncancelled callbacks once at their due readings, including work scheduled by a callback", () => {
  const time = fakeTime();
  const timer = { ...time.timer, elapsed: () => time.timer.elapsed() - FAKE_TIME_START - 5000 };
  const seen: number[] = [];
  timer.schedule(() => {
    seen.push(timer.elapsed());
    timer.schedule(() => { seen.push(timer.elapsed()); }, 2.25);
  }, 5.5);
  const cancel = timer.schedule(() => { seen.push(123); }, 6);
  timer.schedule(() => { seen.push(timer.elapsed()); }, 10);
  cancel(); cancel();
  time.advance(5);
  expect(seen).toEqual([]);
  time.advance(0.5);
  expect(seen).toEqual([-4994.5]);
  time.advance(2.25);
  expect(seen).toEqual([-4994.5, -4992.25]);
  time.advance(2.25);
  expect(seen).toEqual([-4994.5, -4992.25, -4990]);
  cancel();
  time.advance(100);
  expect(seen).toEqual([-4994.5, -4992.25, -4990]);
});
