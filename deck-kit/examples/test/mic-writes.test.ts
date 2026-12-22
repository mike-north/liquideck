/** The mic's writes run one at a time, on writes the test makes. */
import { expect, it } from "vitest";
import { oneAtATime } from "../src/sources/mic.js";

it("starts a write only when the one before it has ended, even in failure", async () => {
  const inOrder = oneAtATime();
  const slow = Promise.withResolvers<undefined>();
  const log: string[] = [];
  const start = inOrder(async () => { log.push("start"); await slow.promise; });
  const stop = inOrder(() => { log.push("stop"); return Promise.resolve(); });
  await Promise.resolve();
  expect(log).toEqual(["start"]);
  slow.reject(new Error("the start failed"));
  await expect(start).rejects.toThrow("the start failed");
  await stop;
  expect(log).toEqual(["start", "stop"]);
});
