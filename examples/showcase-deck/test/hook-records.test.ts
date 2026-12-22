/** Why a session stopped, from its latest hook record, and what an answer may reach. */
import { describe, expect, it } from "vitest";
import { classify, type HookRecord } from "../src/sources/hook-records.js";
import { latest, reply, type Sent } from "../src/sources/sample-sessions.js";
import { at } from "./world.js";

const stop = (last_assistant_message: string, ...statuses: readonly string[]): HookRecord => ({ hook_event_name: "Stop", last_assistant_message, background_tasks: statuses.map((status) => ({ status })) });
const ask = (...questions: readonly { readonly question: string; readonly multiSelect?: boolean }[]): HookRecord => ({
  hook_event_name: "PermissionRequest",
  tool_name: "AskUserQuestion",
  tool_input: { questions: questions.map((each) => ({ ...each, options: [{ label: "Yes" }, { label: "No" }] })) },
});

describe("why a session stopped", () => {
  it.each<readonly [string, HookRecord, string, string]>([
    ["a command needs permission", { hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: "rm -r build" } }, "permission", "rm -r build"],
    ["a command has settings besides", { hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: "ls", description: "List", dangerouslyDisableSandbox: true } }, "permission", 'Bash {"command":"ls","description":"List","dangerouslyDisableSandbox":true}'],
    ["another tool needs permission", { hook_event_name: "PermissionRequest", tool_name: "Write", tool_input: { file_path: "a.txt", content: "hi" } }, "permission", 'Write {"file_path":"a.txt","content":"hi"}'],
    ["a permission was given in the terminal", { hook_event_name: "PostToolUse", tool_name: "Bash" }, "working", "Using Bash"],
    ["the user interrupted it", { hook_event_name: "Interrupt" }, "done", "Interrupted"],
    ["an error came with no message", { hook_event_name: "StopFailure", error: "unknown" }, "failed", "unknown"],
    ["the turn ended with no list of background work", { hook_event_name: "Stop", last_assistant_message: "Fixed." }, "done", "Fixed."],
    ["it asked while background work runs", stop("Delete the old table?", "running"), "question", "Delete the old table?"],
    ["the question ends in Markdown", stop("Moved.\n\n**Delete the old code?**"), "question", "**Delete the old code?**"],
    ["it set itself a wake-up", { hook_event_name: "Stop", last_assistant_message: "I'll look again in an hour.", session_crons: [{}] }, "working", "Waiting for background work"],
    ["an API error ended the turn", { hook_event_name: "StopFailure", error: "rate_limit", last_assistant_message: "API Error: Rate limit reached" }, "failed", "API Error: Rate limit reached"],
    ["the turn ended on a question", stop("All moved.\n\nDelete the old code too?"), "question", "Delete the old code too?"],
    ["the turn ended on a statement", stop("Why did it fail? A typo.\n\nIt is fixed."), "done", "It is fixed."],
    ["background work is still running", stop("Tests are running.", "completed", "running"), "working", "Waiting for background work"],
    ["the user just wrote to it", { hook_event_name: "UserPromptSubmit", prompt: "Carry on" }, "working", "Carry on"],
  ])("%s", (_, record, status, says) => {
    expect(classify(record)).toEqual({ status, says, options: [] });
  });

  it("offers a question's choices only when one tap answers all of it", () => {
    const one = { question: "Ship it?", multiSelect: false };
    expect(classify(ask(one)).options).toEqual([{ label: "Yes" }, { label: "No" }]);
    expect(classify(ask({ question: "Ship it?" })).options).toEqual([{ label: "Yes" }, { label: "No" }]);
    expect(classify(ask({ ...one, multiSelect: true })).options).toEqual([]);
    expect(classify(ask(one, one)).options).toEqual([]);
  });
});

describe("a question's choices", () => {
  it("bring their explanations with them, so the words shown are all of it", () => {
    const options = [{ label: "Yes", description: "Also drops the staging database" }, { label: "No" }];
    expect(classify({ hook_event_name: "PermissionRequest", tool_name: "AskUserQuestion", tool_input: { questions: [{ question: "Migrate?", options }] } })).toEqual({
      status: "question",
      says: "Migrate? Yes: Also drops the staging database",
      options: [{ label: "Yes" }, { label: "No" }],
    });
  });
});

describe("an answer", () => {
  const sent: readonly Sent[] = [{ session: "infra", ask: "first", at: at("10:00"), record: stop("Go?") }];

  it("sets the session it answers working", () => {
    const [next] = reply(sent, { session: "infra", ask: "first", choice: "allow" }, at("10:01"));
    expect(next && classify(next.record).status).toBe("working");
  });

  it("is refused once the session has asked something else", () => {
    const moved: readonly Sent[] = [...sent, { session: "infra", ask: "second", at: at("10:01"), record: stop("And this?") }];
    expect(latest(moved).map(({ ask: current }) => current)).toEqual(["second"]);
    expect(() => reply(moved, { session: "infra", ask: "first", choice: "allow" }, at("10:02"))).toThrow("infra is no longer asking that.");
  });
});
