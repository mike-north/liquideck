/** Example tests record effects. Tests that execute a command action must supply a fake result. */
import { vi } from "vitest";

vi.mock("node:child_process", () => ({
  execFile: () => { throw new Error("Example command ran without a test fake."); },
}));
