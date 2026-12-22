/**
 * The deck's console, routed to the deck's log.
 *
 * On the device, the plugin's process runs one user project's deck and
 * nothing else of the user's, and the Stream Deck app keeps no console for
 * it: what an action's run or a source's fetch writes with `console.log`
 * would go nowhere. The entry point routes the process's console to the
 * same place the deck's own log goes, the SDK's logger, so a person
 * debugging an action reads its output beside the deck's failures.
 *
 * The route passes on exactly what was written, at the console method's
 * level; it adds nothing, a secret's value least of all. A write made
 * while a routed write is being handled (the SDK's logger echoing to the
 * console in debug mode, say) goes to the console as it was, so a log that
 * itself writes to the console never loops. It uses nothing but the
 * console, so it is as Node-free as the deck code it routes.
 */

/** The level a console write goes to the deck's log at: `console.log` is `info`. */
export type ConsoleLevel = "debug" | "info" | "warn" | "error";

/** Where a routed console write goes: the level, and the values written, exactly as the deck passed them. */
export type ConsoleWrite = (level: ConsoleLevel, data: readonly unknown[]) => void;

/** The console methods the route takes over, and the deck's log level for each. */
const LEVELS = { debug: "debug", log: "info", info: "info", warn: "warn", error: "error" } as const satisfies Record<string, ConsoleLevel>;

/** A console method the route takes over. */
type RoutedMethod = keyof typeof LEVELS;

/** The part of a console the route takes over: the global `console` satisfies it. */
export type RoutableConsole = Record<RoutedMethod, (...data: unknown[]) => void>;

/**
 * Route a console's writes to the deck's log until the returned function
 * is called.
 *
 * @param target - The console whose methods are taken over: the process's
 * own `console` in the plugin.
 * @param write - Where each write goes: the level and the values written.
 * @returns A function that puts the console's own methods back.
 */
export function routeConsole(target: RoutableConsole, write: ConsoleWrite): () => void {
  const methods = Object.keys(LEVELS) as RoutedMethod[];
  const originals = new Map(methods.map((method) => [method, target[method]] as const));
  /** Whether a routed write is being handled now, so a write it makes goes to the console as it was. */
  let routing = false;
  for (const method of methods) {
    const original = target[method];
    target[method] = (...data: unknown[]) => {
      if (routing) {
        original.apply(target, data);
        return;
      }
      routing = true;
      try {
        write(LEVELS[method], data);
      } finally {
        routing = false;
      }
    };
  }
  return () => {
    for (const [method, original] of originals) target[method] = original;
  };
}

/** What the deck's log is written to: the SDK's logger satisfies it. */
export type DeckLogger = Record<ConsoleLevel, (...data: unknown[]) => unknown>;

/** The deck's log on the device: one logger, written to by the hosted deck and by the routed console. */
export interface DeckLog {
  /** The hosted deck's own log: a line alone is a warning, a line with its cause an error. */
  readonly log: (line: string, cause?: unknown) => void;
  /** Where the routed console writes, at its level. */
  readonly write: ConsoleWrite;
}

/**
 * The deck's log on the device, over one logger, so the deck's own lines
 * and its code's console output land in the same place.
 *
 * @param logger - The SDK's logger in the plugin.
 * @returns The hosted deck's `log`, and the console route's `write`.
 */
export function deckLog(logger: DeckLogger): DeckLog {
  return {
    log: (line, cause) => {
      if (cause === undefined) logger.warn(line);
      else logger.error(line, cause);
    },
    write: (level, data) => { logger[level](...data); },
  };
}
