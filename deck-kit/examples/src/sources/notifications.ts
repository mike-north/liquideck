/**
 * Notifications, pushed rather than polled: the user's tools drop one JSON
 * file per notification in a folder the deck watches, so this is an event
 * source. Its data is the last ten notifications, each stamped with when it
 * arrived and numbered.
 *
 * While the folder cannot be watched the source is stale, and a
 * notification written then is missed. After a replug the ten are gone: an
 * feed has no past to fetch, and the folder is not read back.
 */
import { readFile, watch } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { defineFeed, oneOf, type DataOf } from "@liquideck/core";

const FOLDER = join(homedir(), ".liquideck", "notifications");

const note = { title: "string", message: "string", level: oneOf("info", "urgent") } as const;

export const notifications = defineFeed({
  name: "notifications",
  keep: 10,
  shape: note,
  connect: async ({ emit, signal }) => {
    for await (const change of watch(FOLDER, { signal })) {
      if (change.eventType !== "rename" || change.filename?.endsWith(".json") !== true) continue;
      const text = await readFile(join(FOLDER, change.filename), "utf8").catch(() => undefined);
      // Each file is one notification, written by the user's tools in the shape above.
      if (text !== undefined) emit(JSON.parse(text) as DataOf<typeof note>);
    }
  },
});
