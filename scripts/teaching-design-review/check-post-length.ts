/**
 * Offline size gate for the plugin poster's dry-run JSON. Measure the actual
 * rendered bodies, including markers, suggestions and demoted findings, rather
 * than SARIF text or a Markdown report that may render differently.
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

/** Host body ceiling; also applied conservatively to individual inline comments. */
const BODY_LIMIT = 65_536;

/** Untrusted JSON must describe a dry-run payload before any size can be accepted. */
function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

try {
  const { values } = parseArgs({ options: { plan: { type: "string" } } });
  if (values.plan === undefined) {
    throw new Error(
      "usage: node scripts/teaching-design-review/check-post-length.ts --plan <plan.json>",
    );
  }
  const plan: unknown = JSON.parse(readFileSync(values.plan, "utf8"));
  if (
    !isObject(plan) ||
    plan["mode"] !== "dry-run" ||
    typeof plan["body"] !== "string" ||
    !Array.isArray(plan["threads"]) ||
    !Array.isArray(plan["demotions"])
  ) {
    throw new Error(
      "Invalid dry-run plan: expected body, threads and demotions; stop before posting.",
    );
  }
  const bodies = [{ label: "review body", text: plan["body"] }];
  for (const [index, thread] of plan["threads"].entries()) {
    if (!isObject(thread) || typeof thread["body"] !== "string") {
      throw new Error(
        "Invalid dry-run plan: every inline comment needs a body; stop before posting.",
      );
    }
    bodies.push({
      label: `inline comment ${String(index + 1)}`,
      text: thread["body"],
    });
  }
  // UTF-16 length is conservative for non-BMP characters and never trims transport content.
  const lengths = bodies.map(({ label, text }) => ({
    label,
    length: text.length,
  }));
  const oversized = lengths.filter(({ length }) => length > BODY_LIMIT);
  if (oversized.length > 0) {
    throw new Error(
      `STOP: ${oversized.map(({ label, length }) => `${label} has ${String(length)} characters (limit ${String(BODY_LIMIT)})`).join("; ")}. Keep the records and stop before posting; the pending draft must remain untouched.`,
    );
  }
  console.log(JSON.stringify({ limit: BODY_LIMIT, bodies: lengths }, null, 2));
} catch (error: unknown) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
