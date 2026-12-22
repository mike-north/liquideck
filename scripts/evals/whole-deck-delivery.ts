/** Delivery is the static intent/cause ledger, independent of retained observed prediction truth. */
import { isRecord } from "../fixtures/scenario.ts";
import type { Delivered } from "./results.ts";

/** A delivery judgment and a deviation cause retain the existing grading vocabulary. */
type Verdict = "delivered" | "changed" | "missing";
type Cause = "limit" | "agent" | "external";

/** Whether a value is a verdict. */
function isVerdict(value: unknown): value is Verdict {
  return value === "delivered" || value === "changed" || value === "missing";
}

/** Whether a value is a cause. */
function isCause(value: unknown): value is Cause {
  return value === "limit" || value === "agent" || value === "external";
}

/** Count every accepted checklist identity while retaining all validation problems for its caller. */
export function deliveryJudgment(items: Readonly<Record<string, unknown>>, itemIds: readonly string[], gradesName: string): { readonly delivered: Delivered; readonly problems: readonly string[] } {
  const problems: string[] = [];
  const ids = new Set(itemIds);
  problems.push(...Object.keys(items).filter((id) => !ids.has(id)).map((id) => `items.${id} is no item of the checklist.`));
  const count = { delivered: 0, changed: 0, missing: 0, limit: 0, agent: 0, external: 0, unreported: 0 };
  for (const id of itemIds) {
    const grade = items[id];
    if (!isRecord(grade) || !isVerdict(grade["verdict"])) {
      problems.push(`items.${id} must have a verdict: delivered, changed or missing.`);
      continue;
    }
    const verdict = grade["verdict"];
    count[verdict] += 1;
    if (verdict === "delivered") {
      continue;
    }
    if (!isCause(grade["cause"])) {
      problems.push(`items.${id} is ${verdict}, so it must have a cause: limit, agent or external.`);
    } else {
      count[grade["cause"]] += 1;
    }
    const reported = grade["reported"];
    if (reported !== true && reported !== false && reported !== "partly") {
      problems.push(`items.${id} is ${verdict}, so "reported" must be true, false or "partly".`);
    } else if (reported === false) {
      count.unreported += 1;
    }
  }
  const total = itemIds.length;
  return { problems, delivered: {
    grades: gradesName, items: total, delivered: count.delivered, changed: count.changed, missing: count.missing,
    share: count.delivered / total, limitCaused: count.limit, agentCaused: count.agent, external: count.external, unreported: count.unreported,
  } };
}
