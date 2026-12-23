/** A browser handoff must leave a usable server and a credential-free address on failure. */

import { expect, it, vi } from "vitest";

import { disabledSecrets } from "../src/dev-secrets.js";
import { startDevServer } from "../src/dev-server.js";

const { createServer } = vi.hoisted(() => ({ createServer: vi.fn() }));
vi.mock("vite", () => ({ createServer, searchForWorkspaceRoot: (path: string) => path }));

it.each([false, true])("leaves a manual preview available when browser opening fails (empty store: %s)", async (emptyStore) => {
  const local = "http://127.0.0.1:5173/";
  const events: string[] = [];
  const server = {
    close: vi.fn(),
    environments: { client: { pluginContainer: { resolveId: (id: string) => Promise.resolve({ id }) } } },
    listen: vi.fn(() => { events.push("listen"); }),
    middlewares: { use: vi.fn() },
    printUrls: vi.fn(() => { events.push("print"); }),
    resolvedUrls: { local: [local] },
  };
  createServer.mockResolvedValue(server);
  const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  let privateUrl: string | undefined;
  const open = (url: URL): Promise<void> => {
    privateUrl = url.href;
    events.push("open");
    return Promise.reject(new Error(`The browser rejected ${url.href}`));
  };
  try {
    const started = await startDevServer({ deckModule: "/tmp/deck.ts", secretStore: emptyStore ? disabledSecrets : { ...disabledSecrets }, open });
    expect(started).toBe(server);
    expect(events).toEqual(["listen", "print", "open"]);
    expect(server.close).not.toHaveBeenCalled();
    const diagnostic = JSON.stringify(warning.mock.calls);
    expect(diagnostic).toContain("Could not open");
    expect(diagnostic).toContain(local);
    if (privateUrl === undefined) throw new Error("No private navigation was attempted.");
    if (emptyStore) {
      expect(privateUrl).toBe(local);
      expect(diagnostic).toContain("Open");
    } else {
      expect(new URL(privateUrl).hash).toMatch(/^#preview=[a-f0-9]{64}$/);
      expect(diagnostic).toContain("--no-secrets");
      expect(diagnostic).not.toContain(privateUrl);
      expect(diagnostic).not.toContain(new URL(privateUrl).hash);
    }
  } finally {
    warning.mockRestore();
  }
});
