/**
 * The lists the tests serve, written by hand for the cases the design
 * names: two tasks past due, none due today, one due soon with no date.
 * Typed by the source, so a field the source drops is an error here.
 */
import type { SourceData } from "@liquideck/core";
import type { omnifocus } from "../src/sources/omnifocus.js";

export const DUE = new Date("2026-11-01T17:00");

export const LISTS: SourceData<typeof omnifocus> = {
  pastDue: [
    { id: "a", title: "Send the invoice", due: DUE },
    { id: "b", title: "Call the bank", due: DUE },
  ],
  dueToday: [],
  dueSoon: [{ id: "c", title: "Book the flight", due: undefined }],
};
