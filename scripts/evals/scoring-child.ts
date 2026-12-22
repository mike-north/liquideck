/**
 * The sealed child that runs a run's deck for the scorer (see
 * `sealed-runner.ts`, which starts it under `seal.ts`'s sandbox).
 *
 * It reads requests on file descriptor 3, one JSON line each (see
 * `wire.ts`), and answers each on the same descriptor: it loads the run's
 * deck with the project's own runtime, starts test decks on it, delivers
 * what the scorer sends, and after each step writes the deck's
 * {@link Snapshot}: its page, what every key on it shows (projected, as
 * the scorer would project it) and what it fired. It judges nothing and is
 * told nothing a verdict is made from: it never sees a scenario, only the
 * data to serve and the keys to press.
 *
 * The deck's own code runs in this process, so what it writes to standard
 * output and standard error is the deck's, and the scorer keeps it only to
 * explain a failure.
 */
import { Socket } from "node:net";

import { PAGE, firedJson, projectionJson } from "../fixtures/deck.ts";
import type { LoadedDeck, RuntimeShown, RuntimeTestDeck } from "../fixtures/deck.ts";
import { loadDeck } from "../fixtures/load-deck.ts";
import { pictureEvidence } from "./picture-evidence.ts";
import { encodeValue, parseRequest } from "./wire.ts";
import type { Request, Snapshot, WireKey, WireSource } from "./wire.ts";

const channel = new Socket({ fd: 3, readable: true, writable: true });
let loaded: LoadedDeck | undefined;
const decks: RuntimeTestDeck[] = [];

/** A failure's message. */
function why(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** What one key shows, projected as the scorer projects it, or the error projecting it threw. */
function keyOf(deck: LoadedDeck, live: RuntimeTestDeck, row: number, column: number): WireKey {
  return controlOf(deck, live.key(row, column));
}

/** The child's own projection/text contract also applies to dials and the strip layer. */
function controlOf(deck: LoadedDeck, key: RuntimeShown): WireKey {
  const tree = key.shows;
  if (tree === null) {
    return { texts: [...key.texts], shows: null };
  }
  try {
    return {
      texts: [...key.texts],
      shows: { projection: projectionJson(deck.projectTree(tree)) },
    };
  } catch (error: unknown) {
    return { texts: [...key.texts], shows: { error: why(error) } };
  }
}

/** Ordinary replies retain current key/surface summaries without applying strict whole-drawing admission to count decks. */
function snapshot(deck: LoadedDeck, live: RuntimeTestDeck): Snapshot {
  const keys: WireKey[] = [];
  for (let row = 0; row < PAGE.rows; row++) {
    for (let column = 0; column < PAGE.columns; column++) {
      keys.push(keyOf(deck, live, row, column));
    }
  }
  const controls = live.dial === undefined || live.strip === undefined ? undefined : {
    dials: Array.from({ length: 6 }, (_, index) => {
      const dial = live.dial?.(index + 1);
      if (dial === undefined) throw new Error("Missing current dial read.");
      return controlOf(deck, dial);
    }), strip: controlOf(deck, live.strip),
  };
  return { page: live.page, keys, ...(controls === undefined ? {} : { controls }), fired: live.fired.map(firedJson), logged: [...(live.logged ?? [])] };
}

/** Whole raw drawing reads are a separate observation responsibility; count replies preserve their permissive projection contract. */
function wholeSnapshot(deck: LoadedDeck, live: RuntimeTestDeck): Snapshot {
  const pictures = live.dial === undefined || live.strip === undefined ? undefined : {
    keys: Array.from({ length: PAGE.rows * PAGE.columns }, (_, index) => pictureEvidence(live.key(Math.floor(index / PAGE.columns), index % PAGE.columns).shows)),
    dials: Array.from({ length: 6 }, (_, index) => pictureEvidence(live.dial?.(index + 1).shows)),
    strip: pictureEvidence(live.strip.shows),
  };
  return { ...snapshot(deck, live), ...(pictures === undefined ? {} : { pictures }) };
}

/** The loaded deck, or fail. */
function theDeck(): LoadedDeck {
  if (loaded === undefined) {
    throw new Error("the deck has not been loaded.");
  }
  return loaded;
}

/** A started deck by number, or fail. */
function started(index: number): RuntimeTestDeck {
  const live = decks[index];
  if (live === undefined) {
    throw new Error(`no deck ${String(index)} was started.`);
  }
  return live;
}

/** A source of the loaded deck by its place in `load`'s list, or fail. */
function sourceAt(index: number): LoadedDeck["sources"][number] {
  const source = theDeck().sources[index];
  if (source === undefined) {
    throw new Error(`the deck has no source ${String(index)}.`);
  }
  return source;
}

/** Carry out one request. */
async function answer(request: Request): Promise<unknown> {
  if (request.op !== "load" && request.op !== "start" && request.op !== "inspectSource") {
    const live = started(request.deck);
    const supported = request.op.startsWith("dial") ? typeof live.dial === "function" : request.op === "disconnect" ? typeof live.disconnect === "function" : request.op === "advance" ? typeof live.advance === "function" : request.op === "flipTo" ? typeof live.flipTo === "function" : request.op === "failRun" ? typeof live.failRun === "function" : true;
    if (!supported) throw new Error(`The installed test deck does not support ${request.op}.`);
  }
  switch (request.op) {
    case "load": {
      loaded = await loadDeck(request.project, request.bundleFile);
      const sources: WireSource[] = loaded.sources.map((source) => ({
        name: source.name,
        shape: source.shape,
        ...(source.keep === undefined ? {} : { keep: source.keep }),
      }));
      return { sources };
    }
    case "inspectSource": {
      const deck = theDeck();
      if (deck.inspectSource === undefined) throw new Error("Missing public source-admission composition.");
      return deck.inspectSource(sourceAt(request.source), request.keep, request.value);
    }
    case "start": {
      const deck = theDeck();
      const live = await deck.startDeck(deck.deck, { at: request.at });
      decks.push(live);
      return { deck: decks.length - 1, snapshot: snapshot(deck, live) };
    }
    case "snapshot":
      return wholeSnapshot(theDeck(), started(request.deck));
    case "serve":
      await started(request.deck).serve(sourceAt(request.source), request.value);
      break;
    case "emit":
      await started(request.deck).emit(sourceAt(request.source), request.value);
      break;
    case "fail":
      await started(request.deck).fail(sourceAt(request.source), request.message);
      break;
    case "disconnect":
      await started(request.deck).disconnect?.(sourceAt(request.source));
      break;
    case "advance":
      await started(request.deck).advance?.(request.ms);
      break;
    case "flipTo":
      await started(request.deck).flipTo?.(request.page);
      break;
    case "dialTurn":
      await started(request.deck).dial?.(request.number).turn(request.ticks);
      break;
    case "dialPress":
      await started(request.deck).dial?.(request.number).press();
      break;
    case "dialHold":
      await started(request.deck).dial?.(request.number).hold();
      break;
    case "failRun":
      await started(request.deck).failRun?.({ actionName: request.action }, request.message);
      break;
    case "replug":
      await started(request.deck).replug();
      break;
    case "tap":
    case "hold":
      await started(request.deck).key(request.row, request.column)[request.op]();
      break;
  }
  return snapshot(theDeck(), started(request.deck));
}

/** Write one reply line. */
function reply(message: unknown): void {
  channel.write(`${JSON.stringify(message)}\n`);
}

let pending = "";
let queue = Promise.resolve();
channel.setEncoding("utf8");
channel.on("data", (chunk: string) => {
  pending += chunk;
  const lines = pending.split("\n");
  pending = lines.pop() ?? "";
  for (const line of lines) {
    // One request at a time, in order, as the scorer sends them.
    queue = queue.then(async () => {
      let id = -1;
      try {
        const request = parseRequest(line);
        id = request.id;
        reply({ id, value: encodeValue(await answer(request)) });
      } catch (error: unknown) {
        reply({ id, error: why(error) });
      }
    });
  }
});
channel.on("end", () => {
  process.exit(0);
});
