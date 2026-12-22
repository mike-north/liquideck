/**
 * What Claude Code tells its hooks, and why a session stopped.
 *
 * Claude Code hands each hook a JSON record. The latest record of a session
 * says what the session is doing now, so the classifier reads that one record
 * and nothing else. The records here have the fields the classifier reads,
 * named and left out as the hooks reference says.
 *
 * @see https://code.claude.com/docs/en/hooks
 */

/** One question of the `AskUserQuestion` tool. */
export interface AskedQuestion {
  readonly question: string;
  readonly multiSelect?: boolean;
  readonly options: readonly { readonly label: string; readonly description?: string }[];
}

/** What a tool was given: any fields, among them the ones two tools are read by. */
export interface ToolInput {
  readonly [field: string]: unknown;
  readonly command?: string;
  readonly questions?: readonly AskedQuestion[];
}

/** The latest hook record of a session, by the event that sent it. */
export type HookRecord =
  | { readonly hook_event_name: "UserPromptSubmit"; readonly prompt: string }
  | { readonly hook_event_name: "PreToolUse" | "PostToolUse" | "PostToolUseFailure"; readonly tool_name: string }
  | { readonly hook_event_name: "PermissionRequest"; readonly tool_name: string; readonly tool_input: ToolInput }
  | { readonly hook_event_name: "Stop"; readonly last_assistant_message?: string; readonly background_tasks?: readonly { readonly status: string }[]; readonly session_crons?: readonly unknown[] }
  | { readonly hook_event_name: "StopFailure"; readonly error: string; readonly last_assistant_message?: string }
  | { readonly hook_event_name: "Interrupt" };

/** Why a session stopped, or `working` when it did not. */
export type Status = "working" | "permission" | "question" | "failed" | "done";

/** What the deck says about a record. */
export interface Classified {
  readonly status: Status;
  /** What the session is doing, or what it needs, in its own words. */
  readonly says: string;
  /** The answers it offers, when one of them answers it whole. */
  readonly options: readonly { readonly label: string }[];
}

/** The last paragraph of a message: where an agent that ends on a question asks it. */
const lastParagraph = (message: string): string => message.trim().split(/\n\s*\n/).at(-1) ?? "";

/** Whether a paragraph ends on a question, whatever Markdown closes it. */
const isQuestion = (paragraph: string): boolean => /\?["'`)\]*_]*$/.test(paragraph);

/** A question in full: what it asks, then what each choice that explains itself says. */
const inFull = ({ question, options }: AskedQuestion): string => [question, ...options.flatMap(({ label, description }) => (description === undefined || description === "" ? [] : [`${label}: ${description}`]))].join(" ");

/**
 * What a tool wants to do: a shell command as it is written, without the
 * agent's own description of it, or, for any other tool or a command given
 * settings besides, all of what the tool was given.
 */
function wants(tool: string, input: ToolInput): string {
  const settings = Object.keys(input).filter((field) => field !== "command" && field !== "description");
  return tool === "Bash" && input.command !== undefined && settings.length === 0 ? input.command : `${tool} ${JSON.stringify(input)}`;
}

/** Why a session stopped, from its latest record. */
export function classify(record: HookRecord): Classified {
  switch (record.hook_event_name) {
    case "UserPromptSubmit":
      return { status: "working", says: record.prompt, options: [] };
    case "PreToolUse":
    case "PostToolUse":
    case "PostToolUseFailure":
      return { status: "working", says: `Using ${record.tool_name}`, options: [] };
    case "PermissionRequest": {
      const { questions } = record.tool_input;
      if (record.tool_name !== "AskUserQuestion" || questions === undefined) return { status: "permission", says: wants(record.tool_name, record.tool_input), options: [] };
      const [first] = questions;
      // One tap can answer one question with one choice. Anything else is answered in the session.
      const answerable = questions.length === 1 && first?.multiSelect !== true;
      return { status: "question", says: questions.map(inFull).join(" "), options: answerable && first !== undefined ? first.options.map(({ label }) => ({ label })) : [] };
    }
    case "StopFailure":
      return { status: "failed", says: record.last_assistant_message ?? record.error, options: [] };
    case "Interrupt":
      return { status: "done", says: "Interrupted", options: [] };
    case "Stop": {
      const says = lastParagraph(record.last_assistant_message ?? "");
      if (isQuestion(says)) return { status: "question", says, options: [] };
      // A turn that ends with work still running, or a wake-up set, starts again by itself; nobody is needed yet.
      const resumes = record.background_tasks?.some((task) => task.status === "running") === true || (record.session_crons ?? []).length > 0;
      return resumes ? { status: "working", says: "Waiting for background work", options: [] } : { status: "done", says, options: [] };
    }
  }
}
