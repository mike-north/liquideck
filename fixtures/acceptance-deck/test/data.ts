/**
 * The data each app serves in a test, as the ask gives it (whole-deck-ask.md,
 * "What each app serves in a test"), with what the second pass adds: a
 * flagged list, the focus record, the Mac's load and notifications. Times
 * are local. Shared by both forms' tests; not counted.
 */
const at = (text: string) => new Date(text);

const task = (id: string, title: string, due: string, flagged = false) => ({ id, title, flagged, due: at(due) });

/** OmniFocus, Normal: past due 3, due today 5, due soon 2, flagged 3, served in OmniFocus's own order. */
export const OMNIFOCUS_NORMAL = {
  pastDue: [
    task("of-101", "Renew passport application", "2026-10-30T17:00", true),
    task("of-102", "Reply to Priya about the API review", "2026-11-01T12:00"),
    task("of-103", "Expense October travel", "2026-10-31T17:00"),
  ],
  dueToday: [
    task("of-201", "Write the migration plan for the session store and circulate it to the platform team", "2026-11-02T17:00", true),
    task("of-202", "Book flights to Lisbon", "2026-11-02T12:00"),
    task("of-203", "Review ofocus-sdk PR", "2026-11-02T15:00"),
    task("of-204", "Call the vet", "2026-11-02T18:00"),
    task("of-205", "Pay the gardener", "2026-11-02T23:59"),
  ],
  dueSoon: [task("of-301", "Draft the Q1 roadmap", "2026-11-03T17:00"), task("of-302", "Renew domain names", "2026-11-04T09:00", true)],
  flagged: [
    task("of-101", "Renew passport application", "2026-10-30T17:00", true),
    task("of-201", "Write the migration plan for the session store and circulate it to the platform team", "2026-11-02T17:00", true),
    task("of-302", "Renew domain names", "2026-11-04T09:00", true),
  ],
};

/** Claude Code, Normal, as the source serves it: classified and in key order. */
export const CLAUDE_NORMAL = {
  sessions: [
    { id: "s-1", name: "liquideck", state: "allow", since: at("2026-11-02T10:36") },
    { id: "s-2", name: "ofocus-sdk", state: "asks", since: at("2026-11-02T10:31") },
    { id: "s-4", name: "dotfiles", state: "done", since: at("2026-11-02T10:12") },
    { id: "s-3", name: "macts", state: "working", since: at("2026-11-02T10:39") },
  ],
} as const;

const light = (id: string, online: boolean, on: boolean, brightness: number, colour: { kelvin?: number; hex?: string }) => ({
  id,
  online,
  on,
  brightness,
  kelvin: colour.kelvin,
  hex: colour.hex,
  scene: undefined,
});

/** Govee, Normal: four lights on (desk, both key lights, shelf), the bedroom lamp offline. */
export const GOVEE_NORMAL = {
  lights: [
    light("desk", true, true, 80, { kelvin: 5000 }),
    light("keyL", true, true, 60, { kelvin: 5600 }),
    light("keyR", true, true, 60, { kelvin: 5600 }),
    light("floor", true, false, 40, { hex: "#ff8c3c" }),
    light("shelf", true, true, 30, { hex: "#5e5ce6" }),
    light("bedroom", false, false, 10, { kelvin: 2200 }),
  ],
};

/** The focus timer, never started. */
export const FOCUS_STOPPED = { endsAt: undefined, pausedLeftMs: undefined };

/** The Mac, busy but fine. */
export const SYSTEM_NORMAL = { cpu: 42, memory: 63, disk: 71, battery: 88 };

/** A build finishing, and a page from on-call. */
export const BUILD_DONE = { title: "Build passed", message: "liquideck main, 2m 14s", level: "info", time: at("2026-11-02T10:40") } as const;
export const PAGED = { title: "Paged", message: "api-gateway 5xx above 2%", level: "urgent", time: at("2026-11-02T10:40") } as const;

/** From Monday 19:15 to Tuesday 08:00. */
export const UNTIL_MORNING_MS = (12 * 60 + 45) * 60_000;
