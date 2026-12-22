/** A secret-enabled preview cannot inherit the user's existing browser state. */

import { EventEmitter } from "node:events";
import { readFile, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, expect, it, vi } from "vitest";

import { openPreview } from "../src/open-preview.js";

const { spawn } = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock("node:child_process", () => ({ spawn }));

afterEach(() => {
  spawn.mockReset();
  vi.unstubAllEnvs();
});

it("opens the exact same origin in a fresh private profile on every launch", async () => {
  vi.stubEnv("BROWSER", "");
  const credential = "a".repeat(64);
  const url = new URL(`http://127.0.0.1:4567/#preview=${credential}`);
  const roots: string[] = [];
  for (const index of [0, 1]) {
    const child = Object.assign(new EventEmitter(), { unref: vi.fn() });
    spawn.mockReturnValue(child);
    const opened = openPreview(url);
    try {
      await vi.waitFor(() => { expect(spawn).toHaveBeenCalledTimes(index + 1); });
      expect(spawn.mock.calls[index]?.[0]).toBe("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
      const args: unknown = spawn.mock.calls[index]?.[1];
      expect(args).toContain("--incognito");
      expect(args).toContain("--no-proxy-server");
      expect(JSON.stringify(spawn.mock.calls[index])).not.toContain(credential);
      if (!Array.isArray(args)) throw new Error("The browser did not get launch arguments.");
      const file = args.find((arg: unknown): arg is string => typeof arg === "string" && arg.startsWith("file://"));
      if (file === undefined) throw new Error("No private launch document was supplied.");
      const root = dirname(fileURLToPath(file));
      roots.push(root);
      expect(args).toContain(`--user-data-dir=${root}/profile`);
      expect((await stat(root)).mode & 0o777).toBe(0o700);
      expect((await stat(fileURLToPath(file))).mode & 0o777).toBe(0o600);
      expect(await readFile(fileURLToPath(file), "utf8")).toContain(url.href);
    } finally {
      child.emit("spawn");
      child.emit("close", 0);
      await opened;
    }
  }
  expect(new Set(roots).size).toBe(2);
  await vi.waitFor(async () => {
    for (const root of roots) await expect(stat(root)).rejects.toMatchObject({ code: "ENOENT" });
  });
});

it("uses the default browser for a preview that carries no credential", async () => {
  vi.stubEnv("BROWSER", "");
  const url = new URL("http://127.0.0.1:4567/");
  const child = new EventEmitter();
  spawn.mockReturnValue(child);

  const opened = openPreview(url);
  child.emit("close", 0);
  await opened;

  expect(spawn).toHaveBeenCalledOnce();
  expect(spawn).toHaveBeenCalledWith("/usr/bin/open", [url.href], { stdio: "ignore" });
});

it("gives manual recovery steps when the isolated browser crashes during startup", async () => {
  vi.stubEnv("BROWSER", "");
  const child = Object.assign(new EventEmitter(), { unref: vi.fn() });
  spawn.mockReturnValue(child);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const credential = "c".repeat(64);
  const opened = openPreview(new URL(`http://127.0.0.1:4567/#preview=${credential}`));
  try {
    await vi.waitFor(() => { expect(spawn).toHaveBeenCalledOnce(); });
    child.emit("spawn");
    child.emit("close", null, "SIGTRAP");
    await opened;
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("Open the printed address"));
    expect(JSON.stringify(warn.mock.calls)).not.toContain(credential);
  } finally {
    warn.mockRestore();
  }
});

it("honors the headless browser setting", async () => {
  vi.stubEnv("BROWSER", "none");
  await openPreview(new URL("http://127.0.0.1:4567/"));
  expect(spawn).not.toHaveBeenCalled();
});
