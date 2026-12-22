/** Guard the example test environment independently of any example or runner mock. */
import nodeProcess from "node:process";
import { expect, it } from "vitest";

it("denies native child processes in the example worker", () => {
  expect(nodeProcess.permission.has("child")).toBe(false);
  expect(() => nodeProcess.getBuiltinModule("node:child_process").spawn("/usr/bin/true")).toThrow(
    expect.objectContaining({ code: "ERR_ACCESS_DENIED", permission: "ChildProcess" }),
  );
});
