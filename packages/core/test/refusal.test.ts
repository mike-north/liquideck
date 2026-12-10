/** A refusal keeps the message for callers and the diagnostic for the log. */
import { describe, expect, it } from "vitest";

import { diagnosticError, diagnosticOf } from "../src/diagnostic-error.js";
import { logSink } from "../src/log-sink.js";
import { logRefusal, prefixRefusal, refusal, refusalError } from "../src/refusal.js";

describe("runtime refusals", () => {
  it("uses the same exact text for a plain error and log line", () => {
    const lines: string[] = [];
    const sink = logSink({ log: line => lines.push(line) });
    const why = prefixRefusal("action failed: ", refusal(new Error("offline")));
    const error = refusalError(why);
    logRefusal(line => { sink.write(line); }, why);

    expect(error.message).toBe("action failed: offline");
    expect(diagnosticOf(error)).toBeUndefined();
    expect(lines).toEqual(["action failed: offline"]);
  });

  it("keeps the full error text and protects captured values before formatting the log", () => {
    const lines: string[] = [];
    const sink = logSink({ log: line => lines.push(line) });
    const token = "fixture-refusal-token";
    sink.record("token", token);
    const why = refusal({ parts: [{ text: `value ${token}`, format: safe => `<${safe}>` }] });
    const error = refusalError(prefixRefusal("source: ", why));
    logRefusal(line => { sink.write(line); }, prefixRefusal("write was refused: ", refusal(error)));

    expect(error.message).toBe(`source: value ${token}`);
    expect(lines).toEqual(["write was refused: source: <value [secret token]>"]);
  });

  it("retains an error's existing message independently of its diagnostic", () => {
    const lines: string[] = [];
    const sink = logSink({ log: line => lines.push(line) });
    const error = diagnosticError({ parts: [{ text: "detail" }] }, () => "world's message");
    const why = prefixRefusal("action failed: ", refusal(error));
    logRefusal(line => { sink.write(line); }, why);

    expect(refusalError(why).message).toBe("action failed: world's message");
    expect(lines).toEqual(["action failed: detail"]);
  });
});
