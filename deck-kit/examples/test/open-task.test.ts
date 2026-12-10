/** The selected task stays visible when an Open run fails, including for an invalid ID. */
import { liveWorld, mountDeck, noSecrets, openUrl, type MountedDeck, type SourceData } from "@liquideck/core";
import { serving, startDeck, type TestDeck } from "@liquideck/testing";
import { expect, test, vi } from "vitest";

import deck from "../src/deck.js";
import { omnifocus } from "../src/sources/omnifocus.js";
import { DUE } from "./data.js";
import { MORNING } from "./world.js";

/** The live world may run deck actions, but the launch command always stays in the test. */
const execFile = vi.hoisted(() => vi.fn((_file, _args, _options, callback: (error: Error | null, stdout: string, stderr: string) => void) => {
  callback(null, "", "");
}));
vi.mock("node:child_process", () => ({ execFile }));

/** Supply one task so a press addresses the given ID without querying OmniFocus. */
const lists = (id: string): SourceData<typeof omnifocus> => ({
  pastDue: [{ id, title: "Send the invoice", due: DUE }],
  dueToday: [],
  dueSoon: [],
});

/** Select the only task in a recording deck, leaving its Open action ready to press. */
async function chooseTask(id: string): Promise<TestDeck> {
  const live = await startDeck(deck, {
    at: MORNING,
    data: [serving(omnifocus, lists(id))],
  });
  await live.key(0, 0).tap();
  await live.key(1, 0).tap();
  expect(live.key(1, 2).texts).toContain("Open");
  return live;
}

/** Tap through the mounted deck so the real action outcome reaches the deck log. */
function tap(live: MountedDeck, row: number, column: number): void {
  live.keyDown(row, column);
  live.keyUp(row, column);
}

test.for(["", " ", ".", "..", "../../forecast?#%2e", "%2e%2e", "ab7XE6LYJBv\n", "é", "\uD800"])(
  "reports an action failure for %j without requesting a launch or disabling Back", async (id) => {
    execFile.mockClear();
    const logged: string[] = [];
    const actions: string[] = [];
    const world = liveWorld({ secrets: noSecrets });
    const live = mountDeck(deck, {
      at: new Date(MORNING),
      world: {
        ...world,
        fetch: () => Promise.resolve(lists(id)),
        perform: (request) => {
          actions.push(request.action);
          return world.perform(request);
        },
      },
      log: (line) => logged.push(line),
    });
    try {
      await vi.waitFor(() => { expect(live.key(0, 0).texts).toContain("1"); });
      tap(live, 0, 0);
      tap(live, 1, 0);
      expect(live.key(1, 2).texts).toContain("Open");

      expect(() => { tap(live, 1, 2); }).not.toThrow();
      expect(actions).toEqual(["openTask"]);
      await vi.waitFor(() => { expect(logged).toContain(`openTask failed: ${JSON.stringify(id)} is not a task id.`); });
      expect(execFile).not.toHaveBeenCalled();
      expect(live.key(1, 0).texts).toContain("Send the invoice");
      expect(live.key(1, 2).texts).toContain("Open");

      tap(live, 1, 3);
      expect(live.key(1, 0).texts).toContain("Send the invoice");
      expect(live.key(1, 2).shows).toBeNull();
    } finally {
      live.stop();
    }
  },
);

test.for(["ab7XE6LYJBv", "ab7XE6LYJBv.0", "abc-123_def"])("requests the explicit task URL for %j", async (id) => {
  const live = await chooseTask(id);
  await live.key(1, 2).tap();

  expect(live.fired).toEqual([{ action: "openUrl", payload: `omnifocus:///task/${id}` }]);
  expect(live.key(1, 0).texts).toContain("Send the invoice");
  await live.workRun(openUrl);
  expect(live.key(1, 0).shows).toBeNull();
});
