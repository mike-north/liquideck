/**
 * The real clients behind the deck's sources and actions: OmniFocus, the
 * Claude Code hook files, the Govee API, the Mac, the focus record, the
 * notification folder and the Mac's load. The study declares them and does
 * not write them, and the acceptance tests never reach them: the test deck
 * serves every source's data and records every action without running it.
 * So each client here is a stand-in whose every call rejects, saying it is
 * not wired, rather than a client that pretends to reach the world.
 */

/**
 * A client whose every method rejects, naming the client and the method.
 *
 * @param client - The client's name, for the message.
 * @returns A stand-in, typed as whichever client it is assigned to.
 */
function unwired(client: string): never {
  return new Proxy(
    {},
    { get: (_target, method) => () => Promise.reject(new Error(`${client}.${String(method)} is not wired in this fixture: its tests serve data and record actions.`)) },
  ) as never;
}

export interface OmniFocusTask {
  readonly id: string;
  readonly title: string;
  readonly flagged: boolean;
  readonly due: Date;
}

export const omnifocusClient: {
  tasks(perspective: string): Promise<readonly OmniFocusTask[]>;
  complete(id: string): Promise<void>;
  deferAndDue(id: string, at: Date): Promise<void>;
  openUrl(url: string): Promise<void>;
  quickEntry(): Promise<void>;
} = unwired("omnifocusClient");

export interface HookRecord {
  readonly id: string;
  readonly name: string;
  readonly event: string;
  readonly message: string;
  readonly since: Date;
}

export const claudeHooks: {
  read(directory: string): Promise<readonly HookRecord[]>;
} = unwired("claudeHooks");

export interface GoveeDevice {
  readonly id: string;
  readonly online: boolean;
  readonly on: boolean;
  readonly brightness: number;
  readonly kelvin: number | undefined;
  readonly hex: string | undefined;
  readonly scene: string | undefined;
}

export type GoveeCommand =
  | { readonly power: boolean }
  | { readonly brightness: number }
  | { readonly kelvin: number }
  | { readonly hue: number };

export const goveeApi: {
  devices(apiKey: string): Promise<readonly GoveeDevice[]>;
  control(apiKey: string, id: string, command: GoveeCommand): Promise<void>;
} = unwired("goveeApi");

export const mac: {
  openFolder(path: string, newWindow: boolean): Promise<void>;
  open(bundleId: string): Promise<void>;
  newWindow(bundleId: string): Promise<void>;
  openUrl(url: string): Promise<void>;
  runShortcut(name: string): Promise<void>;
  playSound(name: string): Promise<void>;
  focusTerminal(sessionId: string): Promise<void>;
} = unwired("mac");

/**
 * The focus timer's record, a small file the deck writes and reads back
 * (`~/.liquideck/focus.json`), and macOS Do Not Disturb set with an end
 * time, so it ends by itself. Unverified: that a Shortcut can turn Focus on
 * until a time; the builder found reading DND needs a system file
 * (builder-closing-report.md:38).
 */
export interface FocusRecord {
  readonly endsAt: Date | undefined;
  readonly pausedLeftMs: number | undefined;
}

export const focusClient: {
  read(): Promise<FocusRecord>;
  write(record: FocusRecord): Promise<void>;
  dndUntil(end: Date): Promise<void>;
  dndOff(): Promise<void>;
} = unwired("focusClient");

/** A notification as Mike's tools write it, one JSON file per notification in a watched folder. */
export interface NotificationRecord {
  readonly title: string;
  readonly message: string;
  readonly level: "info" | "urgent";
  readonly time: Date;
}

export const notificationFolder: {
  /** Calls `each` for every file that appears; resolves when `signal` aborts, rejects if the folder cannot be watched. */
  watch(path: string, each: (record: NotificationRecord) => void, signal: AbortSignal): Promise<void>;
} = unwired("notificationFolder");

/** The Mac's load, as percentages. */
export const systemStats: {
  read(): Promise<{ readonly cpu: number; readonly memory: number; readonly disk: number; readonly battery: number }>;
} = unwired("systemStats");
