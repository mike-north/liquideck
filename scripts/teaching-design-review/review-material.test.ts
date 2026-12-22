/**
 * Review selection and evidence come from committed paths and revisions, not
 * keyword guesses or a truncated hosting-service file list. These cases pin
 * what a reviewer must receive before it can judge prose at a particular head.
 */
import { describe, expect, it } from "vitest";

import {
  gatherMaterial,
  renderMaterial,
  selectPaths,
  type Tools,
} from "./review-material.ts";

/** A small committed tree; a missing blob is an error, never empty evidence. */
function repository(
  paths: readonly string[],
  changed: readonly string[] = paths,
  changedFiles = changed.length,
) {
  const calls: string[][] = [];
  const blobs = new Map(
    paths.map((path) => [path, `Contents of ${path}\nsecond line\n`]),
  );
  const tools: Tools = {
    gh: (...args) => {
      if (args[0] === "issue") {
        return "The ticket's intended outcome";
      }
      return JSON.stringify({
        number: 41,
        title: "Teach and propose",
        body: "Closes #12",
        baseRefOid: "base",
        headRefOid: "head",
        changedFiles,
      });
    },
    git: (...args) => {
      calls.push(args);
      if (args[0] === "rev-parse") {
        return args.at(-1)?.startsWith("base") === true
          ? "base-sha\n"
          : "head-sha\n";
      }
      if (args[0] === "ls-tree") {
        return paths.join("\0") + "\0";
      }
      if (args[0] === "diff" && args.includes("--name-only")) {
        return changed.join("\0") + "\0";
      }
      if (args[0] === "diff") {
        return `diff for ${args.slice(args.indexOf("--") + 1).join(", ")}`;
      }
      if (args[0] === "show") {
        const path = (args[1] ?? "").replace(/^head-sha:/, "");
        const blob = blobs.get(path);
        if (blob === undefined) {
          throw new Error(`missing blob: ${path}`);
        }
        return blob;
      }
      throw new Error(`unexpected command: ${args.join(" ")}`);
    },
  };
  return { tools, calls, blobs };
}

describe("review paths", () => {
  it("selects every deck-kit change, including a deleted file and a non-Markdown asset", () => {
    expect(selectPaths(["deck-kit/old.md", "deck-kit/icon.svg"], [])).toEqual({
      teaching: ["deck-kit/old.md", "deck-kit/icon.svg"],
      design: [],
    });
  });

  it("offers new and changed research documents for a decision by meaning", () => {
    const paths = ["docs/research/new-concept.md", "docs/research/notes.md"];
    expect(selectPaths(paths, paths)).toEqual({ teaching: [], design: paths });
  });

  it("excludes deleted research, neighbouring paths and non-documents", () => {
    expect(
      selectPaths(
        [
          "deck-kitchen/a.md",
          "docs/research.md",
          "docs/research/old.md",
          "docs/research/a.png",
        ],
        ["docs/research/a.png"],
      ),
    ).toEqual({ teaching: [], design: [] });
  });

  it("selects both responsibilities for a mixed change", () => {
    const paths = ["deck-kit/agents/designer.md", "docs/research/concept.md"];
    expect(selectPaths(paths, paths)).toEqual({
      teaching: [paths[0]],
      design: [paths[1]],
    });
  });
});

describe("committed review material", () => {
  it("says nothing to review without reading unrelated blobs or asking for a ticket", () => {
    const { tools, calls } = repository(["README.md"]);
    const material = gatherMaterial(tools, { pr: 41 });
    expect(material).toBeUndefined();
    expect(renderMaterial(material, "#41")).toBe(
      "teaching-design-review: #41 changes no deck-kit files or surviving research documents; nothing to review.",
    );
    expect(calls.some((call) => call[0] === "show")).toBe(false);
  });

  it("refuses an incomplete PR file list instead of returning nothing to review", () => {
    const { tools } = repository(["README.md"], ["README.md"], 2);
    expect(() => gatherMaterial(tools, { pr: 41 })).toThrow(/incomplete/);
  });

  it("gathers separate scoped diffs, numbered head documents, reports and the ticket", () => {
    const paths = [
      "deck-kit/skills/a/SKILL.md",
      "docs/research/a concept.md",
      "BRIEF.md",
      "packages/core/etc/core.api.md",
    ];
    const { tools, calls } = repository(paths, paths.slice(0, 2));
    const material = gatherMaterial(tools, { pr: 41 });
    const rendered = renderMaterial(material, "#41");
    expect(rendered).toContain("head-sha");
    expect(rendered).toContain("diff for deck-kit/");
    expect(rendered).toContain("diff for docs/research/");
    expect(rendered).toContain("1: Contents of docs/research/a concept.md");
    expect(rendered).toContain("Contents of packages/core/etc/core.api.md");
    expect(rendered).toContain("The ticket's intended outcome");
    expect(calls).toContainEqual([
      "diff",
      "--no-ext-diff",
      "--no-textconv",
      "--no-renames",
      "base-sha...head-sha",
      "--",
      "deck-kit/",
    ]);
  });

  it("uses no network commands for a historical revision and freezes the supplied refs", () => {
    const { tools, calls } = repository(["deck-kit/README.md", "BRIEF.md"]);
    const offline: Tools = {
      ...tools,
      gh: () => {
        throw new Error("offline review must not use gh");
      },
    };
    const material = gatherMaterial(offline, { base: "base~1", head: "head" });
    expect(renderMaterial(material, "trial")).toContain("head-sha");
    expect(calls.filter((call) => call[0] === "rev-parse")).toEqual([
      ["rev-parse", "--verify", "--end-of-options", "base~1^{commit}"],
      ["rev-parse", "--verify", "--end-of-options", "head^{commit}"],
    ]);
    expect(calls.some((call) => call[0] === "fetch")).toBe(false);
  });

  it("keeps a move out of deck-kit in teaching while counting the rename only once", () => {
    const { tools, calls } = repository(["BRIEF.md", "docs/moved.md"], [], 1);
    const distinctLists: Tools = {
      ...tools,
      git: (...args) => {
        if (args[0] === "diff" && args.includes("--name-only")) {
          calls.push(args);
          return args.includes("--find-renames")
            ? "docs/moved.md\0"
            : "deck-kit/old.md\0docs/moved.md\0";
        }
        return tools.git(...args);
      },
    };
    const material = gatherMaterial(distinctLists, { pr: 41 });
    expect(material?.selection).toEqual({
      teaching: ["deck-kit/old.md"],
      design: [],
    });
    expect(material?.deleted).toEqual(["deck-kit/old.md"]);
    expect(calls).toContainEqual([
      "diff",
      "--name-only",
      "--find-renames",
      "-z",
      "base-sha...head-sha",
    ]);
    expect(calls).toContainEqual([
      "diff",
      "--name-only",
      "--no-renames",
      "-z",
      "base-sha...head-sha",
    ]);
  });

  it("lists teaching paths and gives deleted teaching files their own section", () => {
    const { tools } = repository(
      ["BRIEF.md", "deck-kit/new.md"],
      ["deck-kit/old.md", "deck-kit/new.md"],
    );
    const rendered = renderMaterial(
      gatherMaterial(tools, { base: "base", head: "head" }),
      "trial",
    );
    const sections = new Map(
      [
        ...rendered.matchAll(/^## ([^\n]+)\n([\s\S]*?)(?=^## |$(?![\s\S]))/gm),
      ].map((match) => [match[1], match[2] ?? ""]),
    );
    expect(sections.get("Selection")).toContain("- deck-kit/old.md");
    expect(sections.get("Selection")).toContain("- deck-kit/new.md");
    expect(sections.get("Deleted teaching files")).toContain(
      "- deck-kit/old.md (deleted)",
    );
    expect(sections.get("Research diff")).not.toContain("deck-kit/old.md");
  });

  it("keeps deletions in the teaching diff without attempting to read their head blob", () => {
    const { tools } = repository(["BRIEF.md"], ["deck-kit/old.md"]);
    expect(
      renderMaterial(
        gatherMaterial(tools, { base: "base", head: "head" }),
        "trial",
      ),
    ).toContain("deck-kit/old.md (deleted)");
  });

  it("refuses a review with no model brief at the frozen head", () => {
    const { tools } = repository(["deck-kit/README.md"]);
    expect(() => gatherMaterial(tools, { base: "base", head: "head" })).toThrow(
      /BRIEF.md/,
    );
  });

  it("propagates missing evidence and unavailable revisions", () => {
    const { tools, blobs } = repository(["deck-kit/README.md", "BRIEF.md"]);
    blobs.delete("deck-kit/README.md");
    expect(() => gatherMaterial(tools, { base: "base", head: "head" })).toThrow(
      /missing blob/,
    );
    const missing: Tools = {
      ...tools,
      git: () => {
        throw new Error("unknown revision");
      },
    };
    expect(() =>
      gatherMaterial(missing, { base: "base", head: "missing" }),
    ).toThrow(/unknown revision/);
  });
});
