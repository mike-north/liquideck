/**
 * The runner that scores an eval run's project: every piece of the
 * project's code runs sealed (see `seal.ts`), and this process only reads
 * back data.
 *
 * - **The deck** is loaded and driven in one sealed child
 *   (`scoring-child.ts`). This process holds a {@link LoadedDeck} whose test
 *   decks are the child's, seen through the wire (`wire.ts`): each call
 *   (`startDeck`, `serve`, `tap`, …) is a request, and its reply is the
 *   deck's snapshot after it, which the test deck's `page`, keys and `fired`
 *   then read. So the scorer's own code (`truth.ts`, the fixtures' checks)
 *   drives the deck exactly as it drives one loaded in process, and makes
 *   every verdict itself; the child is told nothing a verdict is made from.
 * - **The type check and the tests** run as sealed Node processes of their
 *   own.
 *
 * Each runs on a copy of the project of its own (`SealedWork` in
 * `seal.ts`): the deck in `<run>/scoring/deck/`, the type check and the
 * tests in `<run>/scoring/commands/`, both copied before either starts. So
 * nothing the deck's code does as it loads changes what the tests run, and
 * neither can change the project the scorer's own checks read, the reader
 * reads, or the scorer keeps.
 *
 * What the child writes is untrusted, since it runs the agent's code. A
 * reply that does not parse, carries an id nothing asked for, or is not
 * there in time breaks the runner ({@link ProjectRunner.broken}): every call
 * after it fails, and the checks treat what was read through it as a
 * failure. A deck's code can still make its child report anything a deck
 * could show, as a deck written to pass could; it cannot read the scenario,
 * the supervisor's files or credential, or reach the network, the real apps
 * or another process.
 */
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import type { Duplex } from "node:stream";

import { PAGE } from "../fixtures/deck.ts";
import type { LoadedDeck, RuntimeFired, RuntimeKey, RuntimeSource, RuntimeTestDeck } from "../fixtures/deck.ts";
import { parseSourceInspection } from "../fixtures/source-inspection.ts";
import type { CommandOutput, ProjectRunner } from "../fixtures/project-runner.ts";
import type { RunPaths } from "./run-dir.ts";
import { prepareSeal, prepareSealedWork, sealedCommand, sealedEnv } from "./seal.ts";
import type { SealedWork } from "./seal.ts";
import { SCORING_ZONE } from "./truth.ts";
import { MAX_MESSAGE_CHARS, encodeValue, parseLoadReply, parseReply, parseSnapshot, parseStartReply } from "./wire.ts";
import type { Snapshot, WireShows } from "./wire.ts";

/** The longest the child may take to answer one request before the runner counts it broken, in ms. */
export const REPLY_TIMEOUT_MS = 120_000;

/** The most of the child's own output kept to explain a failure, in characters. */
const KEPT_OUTPUT_CHARS = 16 * 1024;

/** A request as the client sends it, without its id. */
type Call = Record<string, unknown> & { readonly op: string };

/**
 * The scorer's end of the wire: sends requests, matches each reply to the
 * request it answers, and breaks for good on the first reply that is not
 * one (see the module comment).
 */
export class WireClient {
  #next = 0;
  #pending = new Map<
    number,
    {
      resolve: (value: unknown) => void;
      reject: (error: Error) => void;
      timer: NodeJS.Timeout;
    }
  >();
  #buffer = "";
  #broken: string | undefined;
  readonly #channel: Duplex;
  readonly #onBreak: () => void;

  /**
   * @param channel - The wire, both ways.
   * @param onBreak - Called once when the client breaks, to stop the child.
   */
  constructor(channel: Duplex, onBreak: () => void = () => undefined) {
    this.#channel = channel;
    this.#onBreak = onBreak;
    channel.setEncoding("utf8");
    channel.on("data", (chunk: string) => {
      this.#read(chunk);
    });
    channel.on("error", (error: Error) => {
      this.break(`the wire to the scorer's child failed: ${error.message}`);
    });
    channel.on("close", () => {
      if (this.#pending.size > 0) {
        this.break("the scorer's child closed the wire with requests unanswered");
      }
    });
  }

  /** Why the client broke, or `undefined` while it holds. */
  get broken(): string | undefined {
    return this.#broken;
  }

  /** Break the client: fail every request waiting and every one after. */
  break(reason: string): void {
    if (this.#broken !== undefined) {
      return;
    }
    this.#broken = `the scorer's child broke its protocol, so nothing it reported is scored: ${reason}`;
    for (const { reject, timer } of this.#pending.values()) {
      clearTimeout(timer);
      reject(new Error(this.#broken));
    }
    this.#pending.clear();
    this.#onBreak();
  }

  #read(chunk: string): void {
    this.#buffer += chunk;
    if (this.#buffer.length > MAX_MESSAGE_CHARS) {
      this.break(`it wrote more than ${String(MAX_MESSAGE_CHARS)} characters without ending a line`);
      return;
    }
    const lines = this.#buffer.split("\n");
    this.#buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (this.#broken !== undefined) {
        return;
      }
      let reply;
      try {
        reply = parseReply(line);
      } catch (error: unknown) {
        this.break(error instanceof Error ? error.message : String(error));
        return;
      }
      const waiting = this.#pending.get(reply.id);
      if (waiting === undefined) {
        this.break(`it answered request ${String(reply.id)}, which is not waiting for an answer`);
        return;
      }
      this.#pending.delete(reply.id);
      clearTimeout(waiting.timer);
      if ("error" in reply) {
        waiting.reject(new Error(reply.error));
      } else {
        waiting.resolve(reply.value);
      }
    }
  }

  /**
   * Send a request and wait for its reply.
   *
   * @returns The reply's value, unread.
   * @throws Error with the child's error, or why the client broke.
   */
  call(request: Call): Promise<unknown> {
    if (this.#broken !== undefined) {
      return Promise.reject(new Error(this.#broken));
    }
    const id = this.#next++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.break(`it did not answer ${request.op} within ${String(REPLY_TIMEOUT_MS / 1000)} s`);
      }, REPLY_TIMEOUT_MS);
      this.#pending.set(id, { resolve, reject, timer });
      this.#channel.write(`${JSON.stringify({ ...request, id })}\n`);
    });
  }
}

/** A key's tree as the sealed test deck shows it: what the child projected, which only {@link sealedDeck}'s `projectTree` reads. */
class SealedTree {
  readonly shows: Exclude<WireShows, null>;
  constructor(shows: Exclude<WireShows, null>) {
    this.shows = shows;
  }
}

/** The deck value the sealed `LoadedDeck` hands out, which its `startDeck` takes. */
const SEALED_DECK = Object.freeze({ sealed: true });

/**
 * A {@link LoadedDeck} driven through the wire: load the project's deck in
 * the child, and return a deck whose test decks are the child's.
 *
 * @param client - The wire.
 * @param project - The project, as the child sees it.
 * @param bundleFile - Where the child writes the bundle.
 * @throws Error when the child could not load the deck, or its reply is not one.
 */
export async function sealedDeck(client: WireClient, project: string, bundleFile: string): Promise<LoadedDeck> {
  const { sources: wired } = parseLoadReply(await client.call({ op: "load", project, bundleFile }));
  const sources: RuntimeSource[] = wired.map((source) => ({
    name: source.name,
    shape: source.shape,
    ...(source.keep === undefined ? {} : { keep: source.keep }),
    patch: () => {
      throw new Error(`${source.name} runs in the scorer's child; the scorer does not patch it.`);
    },
  }));
  const indexOf = (source: RuntimeSource): number => {
    const index = sources.indexOf(source);
    if (index === -1) {
      throw new Error(`${source.name} is not a source of the sealed deck.`);
    }
    return index;
  };

  const testDeck = (deck: number, first: Snapshot): RuntimeTestDeck => {
    let now = first;
    const act = async (request: Call): Promise<void> => {
      now = parseSnapshot(await client.call({ ...request, deck }));
    };
    // Unsupported summaries are a missing capability, not a blank display.
    // Every ordinary child reply replaces this current read alongside keys.
    const controls = (): NonNullable<Snapshot["controls"]> => {
      if (now.controls === undefined) throw new Error("Current surface readings are unavailable from this sealed runtime.");
      return now.controls;
    };
    return {
      get page() {
        return now.page;
      },
      get fired(): readonly RuntimeFired[] {
        return now.fired;
      },
      get logged() { return now.logged ?? []; },
      key: (row: number, column: number): RuntimeKey => {
        if (!Number.isInteger(row) || !Number.isInteger(column) || row < 0 || row >= PAGE.rows || column < 0 || column >= PAGE.columns) {
          throw new RangeError(`there is no key at row ${String(row)}, column ${String(column)} of a ${String(PAGE.rows)} by ${String(PAGE.columns)} page.`);
        }
        const at = row * PAGE.columns + column;
        const key = () => now.keys[at] ?? { texts: [], shows: null };
        return {
          get shows() {
            const { shows } = key();
            return shows === null ? null : new SealedTree(shows);
          },
          get texts() {
            return key().texts;
          },
          tap: () => act({ op: "tap", row, column }),
          hold: () => act({ op: "hold", row, column }),
        };
      },
      serve: (source, data) => act({ op: "serve", source: indexOf(source), value: encodeValue(data) }),
      emit: (feed, event) => act({ op: "emit", source: indexOf(feed), value: encodeValue(event) }),
      fail: (source, message) => act({ op: "fail", source: indexOf(source), message }),
      replug: () => act({ op: "replug" }),
      disconnect: (feed) => act({ op: "disconnect", source: indexOf(feed) }),
      advance: (ms) => act({ op: "advance", ms }),
      flipTo: (page) => act({ op: "flipTo", page }),
      failRun: (action, message) => act({ op: "failRun", action: action.actionName, message }),
      evidence: async () => { await act({ op: "snapshot" }); return parseSnapshot(now); },
      dial: (number) => {
        if (!Number.isInteger(number) || number < 1 || number > 6) throw new RangeError("Dial number must be 1 through 6.");
        return {
          get shows() {
            const shown = controls().dials[number - 1]?.shows;
            if (shown === undefined) throw new Error("The current dial reading is unavailable.");
            return shown === null ? null : new SealedTree(shown);
          },
          get texts() {
            const dial = controls().dials[number - 1];
            if (dial === undefined) throw new Error("The current dial reading is unavailable.");
            return dial.texts;
          },
          press: () => act({ op: "dialPress", number }),
          hold: () => act({ op: "dialHold", number }),
          turn: (ticks) => act({ op: "dialTurn", number, ticks }),
        };
      },
      get strip() {
        return {
          get shows() {
            const shown = controls().strip.shows;
            return shown === null ? null : new SealedTree(shown);
          },
          get texts() { return controls().strip.texts; },
        };
      },
    };
  };

  return {
    deck: SEALED_DECK,
    sources,
    startDeck: async (deck, options) => {
      if (deck !== SEALED_DECK) {
        throw new Error("the sealed deck starts only its own deck.");
      }
      const started = parseStartReply(await client.call({ op: "start", at: options.at }));
      return testDeck(started.deck, started.snapshot);
    },
    inspectSource: async (source, keep, event) => parseSourceInspection(await client.call({ op: "inspectSource", source: indexOf(source), keep, value: encodeValue(event) })),
    projectTree: (tree) => {
      if (!(tree instanceof SealedTree)) {
        throw new Error("the sealed deck projects only the trees its keys show.");
      }
      if ("error" in tree.shows) {
        throw new Error(tree.shows.error);
      }
      return tree.shows.projection;
    },
  };
}

/** The child's module, which `seal.ts` lets the sealed process read. */
const CHILD = fileURLToPath(new URL("./scoring-child.ts", import.meta.url));

/** The last of what a process wrote, kept to explain a failure. */
function keepTail(child: ChildProcess): () => string {
  let kept = "";
  const keep = (chunk: Buffer): void => {
    kept = (kept + chunk.toString("utf8")).slice(-KEPT_OUTPUT_CHARS);
  };
  child.stdout?.on("data", keep);
  child.stderr?.on("data", keep);
  return () => kept;
}

/** The sealed processes' work directories: the deck's child, and the type check's and tests'. */
export const SEALED_WORK = { deck: "deck", commands: "commands" } as const;

/**
 * Untrusted child output and termination facts supplement the protocol reason;
 * they never make a failed wire or an observation trustworthy.
 * @internal
 */
export interface SealedChildDiagnostics {
  /** The existing bounded combined stdout/stderr tail, possibly truncated. */
  readonly outputTail: string;
  /** Terminal process facts; null means close has not been observed, not proof of life. */
  readonly exit: { readonly code: number | null; readonly signal: NodeJS.Signals | null } | null;
  /** The unchanged first protocol failure, independent of output and exit facts. */
  readonly broken: string | null;
}

/** The sealed runner additionally exposes diagnostic evidence without executing another request. @internal */
export interface SealedRunner extends ProjectRunner {
  /**
   * Snapshot the bounded output and exit facts. A broken wire already owns
   * child termination; join that existing close so its final tail is retained.
   * A healthy child's snapshot does not wait for exit or change its lifecycle.
   * @internal
   */
  diagnostics(): Promise<SealedChildDiagnostics>;
}

/**
 * Open the sealed runner for a run: make the work directories afresh, each
 * with its own copy of the project, check that the seal applies and holds,
 * then start the child the deck will run in. There is no unsealed mode: when
 * the seal cannot apply, this refuses.
 *
 * The child runs in {@link SCORING_ZONE}, so what the deck's modules make as
 * they load and every day it works out are that zone's. The type check and
 * the tests run in the machine's zone, as a user's terminal runs them.
 *
 * @param paths - The run.
 * @returns The runner; close it when scoring is done.
 * @throws Error when the seal does not apply.
 */
export async function openSealedRunner(paths: RunPaths): Promise<SealedRunner> {
  const deckWork: SealedWork = await prepareSealedWork(paths, SEALED_WORK.deck);
  const commandsWork: SealedWork = await prepareSealedWork(paths, SEALED_WORK.commands);
  const seal = await prepareSeal(paths, deckWork);
  const commands = await sealedCommand(commandsWork);
  const child = spawn(seal.command, [...seal.prefix, CHILD], {
    cwd: deckWork.project,
    env: sealedEnv(deckWork, SCORING_ZONE),
    stdio: ["ignore", "pipe", "pipe", "pipe"],
  });
  const output = keepTail(child);
  const wire = child.stdio[3] as Duplex;
  const client = new WireClient(wire, () => child.kill("SIGKILL"));
  let closed = false;
  // Exit context stays independent of the first wire failure: channel close
  // can break that wire before process close supplies its output and status.
  let exit: SealedChildDiagnostics["exit"] = null;
  const exited = new Promise<void>((resolve) => {
    child.on("close", (code, signal) => {
      exit = { code, signal };
      if (!closed) {
        client.break(`it exited (${signal ?? `code ${String(code)}`}) while the scorer was using it${output() === "" ? "" : `; it last wrote:\n${output().slice(-2000)}`}`);
      }
      resolve();
    });
  });

  return {
    project: commandsWork.project,
    get broken() {
      return client.broken;
    },
    diagnostics: async () => {
      if (client.broken !== undefined) await exited;
      return { outputTail: output(), exit, broken: client.broken ?? null };
    },
    loadDeck: () => sealedDeck(client, deckWork.project, join(deckWork.dir, "deck.mjs")),
    node: (args) =>
      new Promise<CommandOutput>((resolve) => {
        const command = spawn(commands.command, [...commands.prefix, ...args], {
          cwd: commandsWork.project,
          env: sealedEnv(commandsWork, process.env["TZ"]),
          stdio: ["ignore", "pipe", "pipe"],
        });
        // Kept apart and joined stdout first, as the trusted runner's execFile joins them, so a failure's tail reads the same.
        let stdout = "";
        let stderr = "";
        command.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString("utf8")));
        command.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString("utf8")));
        command.on("error", (error) => {
          resolve({ ok: false, output: error.message });
        });
        command.on("close", (code, signal) => {
          resolve({
            ok: code === 0,
            output: stdout + stderr || (code === 0 ? "" : `exited ${signal ?? `with code ${String(code)}`}`),
          });
        });
      }),
    close: async () => {
      closed = true;
      child.kill("SIGKILL");
      await exited;
    },
  };
}
