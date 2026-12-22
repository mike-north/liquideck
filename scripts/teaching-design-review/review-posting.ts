/**
 * Prepare one specialist review for the existing poster. The plugin's merge can
 * combine different concerns on one line; raw logs remain the authoritative
 * verdicts and supply a compact index whenever counts or finding ids differ.
 */

/** JSON objects stay unknown at the boundary so malformed receipts cannot imply a clean review. */
type JsonObject = Record<string, unknown>;

/** An object with named JSON fields, rather than an array or null. */
function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Read results only after verifying every run's revision and basic SARIF shape. */
function resultsAt(log: unknown, head: string): JsonObject[] {
  if (
    !isObject(log) ||
    !Array.isArray(log["runs"]) ||
    log["runs"].length === 0
  ) {
    throw new Error("Review log has no runs");
  }
  const results: JsonObject[] = [];
  for (const value of log["runs"]) {
    const run: unknown = value;
    if (
      !isObject(run) ||
      !Array.isArray(run["versionControlProvenance"]) ||
      run["versionControlProvenance"].length === 0 ||
      !run["versionControlProvenance"].every(
        (entry: unknown) => isObject(entry) && entry["revisionId"] === head,
      )
    ) {
      throw new Error(`Review log does not belong to head ${head}`);
    }
    if (!Array.isArray(run["results"])) {
      throw new Error("Review log has no results array");
    }
    for (const entry of run["results"]) {
      const result: unknown = entry;
      if (
        !isObject(result) ||
        !isObject(result["message"]) ||
        typeof result["message"]["text"] !== "string"
      ) {
        throw new Error("Review finding has no message");
      }
      results.push(result);
    }
  }
  return results;
}

/** Stable recorder ids let comparison detect a lost result even when another result replaces its count. */
function findingId(result: JsonObject): string {
  const properties = result["properties"];
  if (
    !isObject(properties) ||
    typeof properties["findingId"] !== "string" ||
    properties["findingId"] === ""
  ) {
    throw new Error("Review result has no finding id");
  }
  return properties["findingId"];
}

/** Keep index fields on one Markdown line, including messages containing code or markup. */
function indexText(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[\\`*_[\]|]/g, "\\$&");
}

/** A short label identifies the concern; its complete explanation belongs in the raw records. */
function findingTitle(result: JsonObject): string {
  const message = result["message"];
  const text =
    isObject(message) && typeof message["text"] === "string"
      ? message["text"].replace(/\s+/g, " ").trim()
      : "";
  const sentence = /^.*?[.!?](?:\s|$)/.exec(text)?.[0]?.trim() ?? text;
  return indexText(
    sentence.length > 120 ? sentence.slice(0, 119) + "…" : sentence,
  );
}

/** Prefer a recorded source line, retaining file scope when the recorder supplies no line. */
function findingLocation(result: JsonObject): string {
  const properties = result["properties"];
  const locations = result["locations"];
  const first: unknown = Array.isArray(locations) ? locations[0] : undefined;
  const physical = isObject(first) ? first["physicalLocation"] : undefined;
  const artifact = isObject(physical)
    ? physical["artifactLocation"]
    : undefined;
  const region = isObject(physical) ? physical["region"] : undefined;
  if (
    (isObject(properties) && properties["scope"] === "pr") ||
    !isObject(artifact) ||
    typeof artifact["uri"] !== "string"
  ) {
    return "pull-request-wide";
  }
  const line = isObject(region) ? region["startLine"] : undefined;
  return indexText(
    artifact["uri"] + (typeof line === "number" ? `:${String(line)}` : ""),
  );
}

/** Raw verdicts and pre-appendix counts accompany the SARIF sent to the poster. @internal */
export interface PreparedPosting {
  /** SARIF with all original merge data and a PR-scoped provenance/coverage note. */
  readonly log: JsonObject;
  /** Counts before adding any posting-only metadata. */
  readonly rawCount: number;
  readonly mergedCount: number;
  /** Raw finding ids absent from the merge, independent of its result count. */
  readonly missingFindingIds: readonly string[];
  /** Whether the body indexes every raw result rather than just the merged list. */
  readonly includesRawList: boolean;
  /** A missing or contradictory verdict is an error, never a clean entry. */
  readonly verdicts: Readonly<Record<string, "clean" | "changes requested">>;
}

/**
 * Require every applicable reviewer at head and preserve raw findings when the
 * merge's count or finding ids differ. Inputs are not edited, so raw and merged receipts stay
 * available for inspection independently of the posting payload.
 * @internal
 */
export function preparePosting(
  rawLogs: Readonly<Record<string, unknown>>,
  merged: unknown,
  head: string,
  required: readonly string[],
): PreparedPosting {
  if (required.length === 0 || new Set(required).size !== required.length) {
    throw new Error("Required reviewers must be a nonempty distinct list");
  }
  const raw: { readonly reviewer: string; readonly finding: JsonObject }[] = [];
  const verdicts: Record<string, "clean" | "changes requested"> = {};
  for (const reviewer of required) {
    if (
      !["api-reviewer", "teaching-reviewer", "design-reviewer"].includes(
        reviewer,
      ) ||
      !(reviewer in rawLogs)
    ) {
      throw new Error(`Incomplete review: missing ${reviewer}`);
    }
    const results = resultsAt(rawLogs[reviewer], head);
    const verdictRule = reviewer.replace(/-reviewer$/, "") + "-verdict";
    const summaries = results.filter(
      (result) => result["ruleId"] === verdictRule,
    );
    if (summaries.length !== 1) {
      throw new Error(
        `Incomplete review: ${reviewer} needs exactly one verdict`,
      );
    }
    const summary = summaries[0];
    const message =
      summary !== undefined && isObject(summary["message"])
        ? summary["message"]["text"]
        : undefined;
    const match =
      typeof message === "string"
        ? /Verdict:\s*(clean|changes requested)\b/i.exec(
            message.replaceAll("**", ""),
          )
        : null;
    if (match === null) {
      throw new Error(`Incomplete review: ${reviewer} has no explicit verdict`);
    }
    const clean = match[1]?.toLowerCase() === "clean";
    if (
      clean &&
      results.some(
        (result) =>
          result["level"] === "warning" || result["level"] === "error",
      )
    ) {
      throw new Error(`${reviewer} says clean but records a blocking finding`);
    }
    verdicts[reviewer] = clean ? "clean" : "changes requested";
    raw.push(...results.map((finding) => ({ reviewer, finding })));
  }
  if (Object.keys(rawLogs).some((reviewer) => !required.includes(reviewer))) {
    throw new Error("Work area contains a reviewer outside the required list");
  }
  const mergedResults = resultsAt(merged, head);
  if (
    !isObject(merged) ||
    !Array.isArray(merged["runs"]) ||
    merged["runs"].length !== 1
  ) {
    throw new Error("The merged review must have exactly one run");
  }
  const run: unknown = merged["runs"][0];
  if (!isObject(run)) {
    throw new Error("Invalid merged review run");
  }
  const mergedIds = new Set(mergedResults.map(findingId));
  const missingFindingIds = [
    ...new Set(
      raw
        .map((entry) => findingId(entry.finding))
        .filter((id) => !mergedIds.has(id)),
    ),
  ];
  const includesRawList =
    raw.length !== mergedResults.length || missingFindingIds.length > 0;
  const note = [
    `Specialist review pipeline at ${head}. Raw findings: ${String(raw.length)}; merged findings: ${String(mergedResults.length)}.`,
    "<!-- code-review:v1 finding:pr-review-pipeline part:1/1 -->",
    "### Recorded specialist verdicts",
    ...Object.entries(verdicts).map(
      ([reviewer, verdict]) => `- ${reviewer}: **${verdict}**`,
    ),
  ];
  if (includesRawList) {
    note.push(
      "### Complete findings before merge",
      "Counts or finding ids differ. Every original id follows; full text is kept with the review's records.",
    );
    for (const entry of raw) {
      const id = findingId(entry.finding);
      const level = entry.finding["level"];
      const severity = typeof level === "string" ? level : "warning";
      note.push(
        `- ${indexText(id)} | ${indexText(severity)} | ${findingLocation(entry.finding)} | ${findingTitle(entry.finding)}${missingFindingIds.includes(id) ? " | **missing from merge**" : ""}`,
      );
    }
  }
  // The renderer appends attribution to the final paragraph; keep it separate from the index.
  note.push(
    "The recorded verdicts above remain the merge gate, independently of the poster's computed headline.",
  );
  const coverage = {
    ruleId: "review-pipeline-coverage",
    level: "note",
    message: { text: note.join("\n\n") },
    properties: {
      scope: "pr",
      reviewer: "pr-review-pipeline",
      findingId: "pr-review-pipeline-coverage",
    },
  };
  return {
    log: {
      ...merged,
      runs: [{ ...run, results: [...mergedResults, coverage] }],
    },
    rawCount: raw.length,
    mergedCount: mergedResults.length,
    missingFindingIds,
    includesRawList,
    verdicts,
  };
}
