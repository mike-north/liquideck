/**
 * `openUrl` on the live world: what it hands macOS's `open`, what it
 * refuses before `open` runs, and how a failure reaches the deck's log. `node:child_process` is stood in for, so nothing is opened; each
 * test asserts the program, the arguments and the options the run passed.
 *
 * @see https://ss64.com/mac/open.html `open [file | URL]`
 * @see https://url.spec.whatwg.org/#concept-basic-url-parser how a URL is parsed and serialised
 */
import { noSecrets } from "../../src/index.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { key, liveWorld, mountDeck, openUrl, type Do } from "../../src/index.js";
import { MONDAY, flush, label, oneKey, tap } from "./helpers.js";

/** What a stood-in `execFile` is called back with: an error or none, and what `open` wrote. */
type Callback = (error: Error | null, stdout: string, stderr: string) => void;

const execFile = vi.hoisted(() => vi.fn<(file: string, args: readonly string[], options: { readonly signal?: AbortSignal; readonly shell?: unknown }, callback: Callback) => void>());
/** Whether the stood-in module has `execFile`; a browser's stand-in for `node:child_process`, as in the simulator's page, has none. */
const childProcess = vi.hoisted(() => ({ hasExecFile: true }));
vi.mock("node:child_process", () => ({
  get execFile() {
    return childProcess.hasExecFile ? execFile : undefined;
  },
}));

afterEach(() => {
  execFile.mockReset();
});

/** `open` exits 0 having written nothing. */
const opens = () => {
  execFile.mockImplementation((_file, _args, _options, callback) => {
    callback(null, "", "");
  });
};

/** Tap a key firing `effect` on a deck mounted on the live world, and return what the deck logged. */
async function tapLive(effect: Do): Promise<readonly string[]> {
  const logged: string[] = [];
  const running = mountDeck(oneKey(key({ show: () => label("go"), tap: effect })), {  at: MONDAY, world: liveWorld({ secrets: noSecrets }), log: (line) => logged.push(line) });
  tap(running, 0, 0);
  // The run imports child_process, then waits on `open`'s callback.
  for (let i = 0; i < 3; i += 1) await flush();
  return logged;
}

describe("openUrl", () => {
  it("hands /usr/bin/open the URL as its one argument, with no shell, and the run's abort signal", async () => {
    opens();
    expect(await tapLive(openUrl("omnifocus:///forecast"))).toEqual([]);
    expect(execFile).toHaveBeenCalledTimes(1);
    const [file, args, options] = execFile.mock.calls[0] ?? [];
    expect(file).toBe("/usr/bin/open");
    expect(args).toEqual(["omnifocus:///forecast"]);
    expect(options?.shell).toBeUndefined();
    expect(options?.signal).toBeInstanceOf(AbortSignal);
  });

  it("keeps a value from data with shell syntax in it inside the one URL argument", async () => {
    opens();
    await tapLive(openUrl("x-test:$(touch%20/tmp/owned);echo"));
    expect(execFile.mock.calls[0]?.[1]).toEqual(["x-test:$(touch%20/tmp/owned);echo"]);
  });

  it("passes traversal as a different path when interpolated raw and as one URL segment when encoded", async () => {
    opens();
    const id = "../../forecast";
    await tapLive(openUrl(`omnifocus:///task/${id}`));
    await tapLive(openUrl(`omnifocus:///task/${encodeURIComponent(id)}`));
    expect(execFile.mock.calls.map((call) => call[1])).toEqual([["omnifocus:///forecast"], ["omnifocus:///task/..%2F..%2Fforecast"]]);
  });

  it("opens the URL as parsed: a space in a path made of segments is sent as %20, and a mailto: URL keeps it", async () => {
    opens();
    await tapLive(openUrl("omnifocus:///perspective/Due Soon"));
    await tapLive(openUrl("mailto:hi there@example.com"));
    expect(execFile.mock.calls.map((call) => call[1])).toEqual([["omnifocus:///perspective/Due%20Soon"], ["mailto:hi there@example.com"]]);
  });

  it("normalizes a complete dot segment even after encodeURIComponent", async () => {
    opens();
    expect(encodeURIComponent("..")).toBe("..");
    await tapLive(openUrl(`omnifocus:///task/${encodeURIComponent("..")}`));
    expect(execFile.mock.calls[0]?.[1]).toEqual(["omnifocus:///"]);
  });

  it("fails, and the deck logs what macOS said, when no app opens the URL", async () => {
    execFile.mockImplementation((_file, _args, _options, callback) => {
      callback(new Error("Command failed: /usr/bin/open nothing-handles-this:x"), "", "No application knows how to open URL nothing-handles-this:x.\n");
    });
    expect(await tapLive(openUrl("nothing-handles-this:x"))).toEqual(["openUrl failed: macOS could not open nothing-handles-this:x: No application knows how to open URL nothing-handles-this:x."]);
  });

  it("opens nothing and fails, logged, where there is no process to run open with, as in the simulator's page", async () => {
    childProcess.hasExecFile = false;
    try {
      expect(await tapLive(openUrl("omnifocus:///forecast"))).toEqual([
        "openUrl failed: could not open omnifocus:///forecast: there is no process to open it with here (the simulator's page runs no process), so nothing was opened.",
      ]);
    } finally {
      childProcess.hasExecFile = true;
    }
  });

  it("logs the process's own error when open said nothing", async () => {
    execFile.mockImplementation((_file, _args, _options, callback) => {
      callback(new Error("spawn /usr/bin/open ENOENT"), "", "");
    });
    expect(await tapLive(openUrl("https://example.com/"))).toEqual(["openUrl failed: macOS could not open https://example.com/: spawn /usr/bin/open ENOENT"]);
  });
});

/** The refusal of a value that is not a URL with a scheme. */
const NOT_A_URL = (url: string) => new TypeError(`${JSON.stringify(url)} is not a URL with a scheme, such as "omnifocus:///forecast".`);

describe("openUrl(url), refused when it is called (API review of #186: the test deck never runs a press's run, so a refusal there reached only the Mac)", () => {
  it.each([
    ["an option of open's", "-a Calculator"],
    ["a bare word", "forecast"],
    ["a path", "/Applications/Calculator.app"],
    ["the empty string", ""],
  ])("throws a TypeError for %s, which is not a URL with a scheme", (_what, url) => {
    expect(() => openUrl(url)).toThrow(NOT_A_URL(url));
    expect(() => openUrl(url)).toThrow(TypeError);
  });

  it("throws a TypeError for a file URL, since opening a file could run it", () => {
    expect(() => openUrl("file:///Users/someone/run-me.command")).toThrow(
      new TypeError('"file:///Users/someone/run-me.command" is a file URL; opening a file could run it, so openUrl opens no file.'),
    );
  });

  it("refuses in the same words where URL.parse does not exist, as in an older browser (PR #186 review)", () => {
    vi.stubGlobal("URL", Object.assign(class extends URL {}, { parse: undefined }));
    try {
      expect(() => openUrl("-a Calculator")).toThrow(NOT_A_URL("-a Calculator"));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("throws in the press when the URL is built from data at press time: the press is refused, nothing runs and open is never called", () => {
    const logged: string[] = [];
    const id = "not a url";
    const running = mountDeck(oneKey(key({ show: () => label("Open"), tap: () => openUrl(id) })), {  at: MONDAY, world: liveWorld({ secrets: noSecrets }), log: (line) => logged.push(line) });
    expect(() => { tap(running, 0, 0); }).toThrow(NOT_A_URL(id));
    expect(execFile).not.toHaveBeenCalled();
    expect(logged).toEqual([]);
  });
});
