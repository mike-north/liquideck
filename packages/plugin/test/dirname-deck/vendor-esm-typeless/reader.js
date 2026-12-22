/*! licence banner */import { join } from "node:path";

/** Typeless package, ESM syntax: Node 24 detects and loads it as ES module, where `__dirname` is undefined. */
export const value = join("a") + (typeof __dirname === "string" ? "cjs-branch" : "esm-branch");
