/**
 * Notifications, pushed: Mike's tools drop a JSON file per notification in
 * a folder the deck watches. A feed, not a polled one.
 *
 * Failure and staleness: while the folder cannot be watched, the source is
 * stale and a notification written then is missed (the toast cannot show
 * what the deck never heard). The runtime watches again with backoff. After
 * a replug the last ten are gone; the folder is not read back.
 */
import { defineFeed, oneOf } from "@liquideck/core";
import { notificationFolder } from "./clients.js";

export const LEVELS = ["info", "urgent"] as const;

export const notifications = defineFeed({
  name: "notifications",
  keep: 10,
  shape: { title: "string", message: "string", level: oneOf(...LEVELS), time: "date" },
  connect: ({ emit, signal }) => notificationFolder.watch("~/.liquideck/notifications", emit, signal),
});
