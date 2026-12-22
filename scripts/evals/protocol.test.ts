/** The instrument log's framing belongs to the section, and changes read oldest first. */
import { readFile } from "node:fs/promises";

import { expect, it } from "vitest";

it("opens the instrument log with its framing and puts the fourth through sixth entries after the third", async () => {
  const protocol = await readFile(new URL("../../scenarios/omnifocus-counts/README.md", import.meta.url), "utf8");
  const log = protocol.split("## Instrument changes\n")[1] ?? "";
  expect(log.trimStart()).toMatch(/^A later results file or report points at a change by its heading here\./);
  const headings = [...log.matchAll(/^### .*$/gm)].map(([heading]) => heading);
  const positions = ["third", "fourth", "fifth", "sixth"].map((ordinal) => headings.findIndex((heading) => heading.includes(`(${ordinal})`)));
  expect(positions.every((position) => position >= 0)).toBe(true);
  expect(positions).toEqual([...positions].sort((a, b) => a - b));
});
