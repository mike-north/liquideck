/**
 * The dev server keeps a secret's value off the network and off the disk.
 * Started as the `liquideck-simulator` command starts it, for a deck in a
 * temporary project and with a store written for the test, it listens on
 * the loopback interface only. The page, its bootstrap and the deck are
 * served and the page's request for the secret is answered, and then
 * neither anything the server served but that answer nor any file it
 * wrote holds the value: not under the temporary project, the page's
 * directory or Vite's cache. A page on another host name that resolves
 * to this machine (DNS rebinding) is same-origin to the browser, so its
 * request carries `Sec-Fetch-Site: same-origin`; the server refuses it by
 * its `Host` before the secrets route sees it. The value is a sentinel made
 * for this run.
 *
 * @see https://vite.dev/guide/api-javascript#createserver
 * @see https://vite.dev/config/server-options#server-allowedhosts
 */
import { randomUUID } from "node:crypto";
import { get } from "node:http";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import type { SecretStore } from "@liquideck/core";
import { userSecrets } from "@liquideck/secrets";
import { describe, expect, it, vi } from "vitest";

import { startDevServer } from "../src/dev-server.js";
import { devServerSecrets, previewCredential } from "../src/page/secrets.js";
import { PREVIEW_FIELD } from "../src/preview-protocol.js";
import { withTemporaryProject } from "./temporary-project.js";

/** A value no file can already hold. */
const SENTINEL = `sentinel-${randomUUID()}`;

/** A store written for the test, holding the sentinel under `mactsApiKey`. */
const store: SecretStore = {
  read: (name) => Promise.resolve(name === "mactsApiKey" ? SENTINEL : undefined),
  howToStore: () => "",
};

/** Every file under a directory, if it exists. */
async function filesUnder(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { recursive: true, withFileTypes: true });
    return entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
  } catch {
    return [];
  }
}

/** Finds files holding a protected marker, checking every surviving file. */
async function filesHolding(files: readonly string[], marker: string, read: (file: string, encoding: "utf8") => Promise<string> = readFile): Promise<string[]> {
  const holding: string[] = [];
  for (const file of files) {
    let contents: string;
    try {
      contents = await read(file, "utf8");
    } catch (error) {
      // Vite may replace a cache file after it was listed; only an absent file needs no check.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    if (contents.includes(marker)) {
      holding.push(file);
    }
  }
  return holding;
}

/**
 * A GET sent with headers a browser sets itself, `Host` among them, which
 * `fetch` will not let a caller choose.
 */
function getAs(address: AddressInfo, path: string, headers: Readonly<Record<string, string>>): Promise<{ status: number | undefined; body: string }> {
  return new Promise((resolve, reject) => {
    const request = get({ host: address.address, port: address.port, path, headers }, (response) => {
      let body = "";
      response.on("data", (chunk: Buffer) => (body += chunk.toString()));
      response.on("end", () => {
        resolve({ status: response.statusCode, body });
      });
    });
    request.on("error", reject);
  });
}

/** Capture the private navigation in place of the desktop browser. */
function previewLaunch(): { open: (url: URL) => Promise<void>; url: () => URL } {
  let navigation: URL | undefined;
  return {
    open: (url) => {
      navigation = url;
      return Promise.resolve();
    },
    url: () => {
      if (navigation === undefined) throw new Error("No private navigation was delivered.");
      return navigation;
    },
  };
}

describe("the written-file secret check", () => {
  it("ignores a file removed after listing and checks a surviving file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "liquideck-scan-"));
    try {
      const removed = join(dir, "removed");
      const survivor = join(dir, "survivor");
      await writeFile(removed, "ordinary");
      await writeFile(survivor, "ordinary");
      const listed = await filesUnder(dir);
      await unlink(removed);
      expect(await filesHolding([removed, ...listed.filter((file) => file !== removed)], SENTINEL)).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("still finds a sentinel in a surviving file after a listed file disappears", async () => {
    const dir = await mkdtemp(join(tmpdir(), "liquideck-scan-"));
    try {
      const removed = join(dir, "removed");
      const survivor = join(dir, "survivor");
      await writeFile(removed, "ordinary");
      await writeFile(survivor, SENTINEL);
      const listed = await filesUnder(dir);
      await unlink(removed);
      expect(await filesHolding([removed, ...listed.filter((file) => file !== removed)], SENTINEL)).toEqual([survivor]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("propagates other read errors after a listed file disappears", async () => {
    const dir = await mkdtemp(join(tmpdir(), "liquideck-scan-"));
    try {
      const removed = join(dir, "removed");
      const survivor = join(dir, "survivor");
      await writeFile(removed, "ordinary");
      await writeFile(survivor, "ordinary");
      const listed = await filesUnder(dir);
      await unlink(removed);
      const denied = Object.assign(new Error("read denied"), { code: "EACCES" });
      const read = async (file: string, encoding: "utf8"): Promise<string> => {
        if (file === survivor) throw denied;
        return readFile(file, encoding);
      };
      await expect(filesHolding([removed, ...listed.filter((file) => file !== removed)], SENTINEL, read)).rejects.toBe(denied);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("the dev server", () => {
  it("opens the preview on its own listener when the requested port is occupied", async () => {
    await withTemporaryProject(async (project) => {
      const deckModule = join(project, "deck.ts");
      await writeFile(deckModule, "export default { kind: \"deck\" };\n");
      const earlier = await startDevServer({ deckModule, secretStore: store, open: false, port: 0 });
      try {
        const earlierAddress = earlier.httpServer?.address() as AddressInfo;
        const launch = previewLaunch();
        const server = await startDevServer({ deckModule, secretStore: store, open: launch.open, port: earlierAddress.port });
        try {
          const address = server.httpServer?.address() as AddressInfo;
          expect(launch.url().origin).toBe(`http://127.0.0.1:${String(address.port)}`);
          expect(address.port).not.toBe(earlierAddress.port);
        } finally {
          await server.close();
        }
      } finally {
        await earlier.close();
      }
    });
  });

  it("refuses a local client that sends the browser's same-origin header without the launch credential", async () => {
    await withTemporaryProject(async (project) => {
      const deckModule = join(project, "deck.ts");
      await writeFile(deckModule, "export default { kind: \"deck\" };\n");
      const server = await startDevServer({ deckModule, secretStore: store, open: false, port: 0 });
      try {
        const address = server.httpServer?.address() as AddressInfo;
        const answer = await getAs(address, "/__liquideck/secrets/mactsApiKey", { "Sec-Fetch-Site": "same-origin" });
        expect(answer, "an unauthenticated client must not receive the stored sentinel").toEqual({
          status: 403,
          body: "The simulator's page alone may ask for a secret.",
        });
        const wrong = await getAs(address, "/__liquideck/secrets/mactsApiKey", { "Sec-Fetch-Site": "same-origin", Authorization: `Bearer ${"0".repeat(64)}` });
        expect(wrong).toEqual(answer);
      } finally {
        await server.close();
      }
    });
  });

  it("authenticates the privately opened tab and its reload without publishing the credential or the secret", async () => {
    await withTemporaryProject(async (project) => {
      const deckModule = join(project, "deck.ts");
      await writeFile(deckModule, "export default { kind: \"deck\" };\n");
      const launch = previewLaunch();
      const server = await startDevServer({ deckModule, secretStore: store, open: launch.open, port: 0 });
      const served: string[] = [];
      const navigation = launch.url();
      const tab = new Map<string, string>();
      const storage = {
        getItem: (key: string) => tab.get(key) ?? null,
        setItem: (key: string, value: string) => { tab.set(key, value); },
      };
      try {
        const address = server.httpServer?.address() as AddressInfo;
        expect(address.address).toBe("127.0.0.1");
        expect(navigation.origin).toBe(`http://127.0.0.1:${String(address.port)}`);

        for (const path of ["/", "/index.html", "/main.js", "/secrets.js", "/@vite/client", `/@fs${deckModule}`]) {
          const response = await fetch(`${navigation.origin}${path}`);
          expect(response.status, path).toBe(200);
          const body = await response.text();
          if (path === "/main.js") {
            // A parser-inserted module waits for its static deck dependency
            // before the document dispatches DOMContentLoaded.
            expect.soft(body.split("//# sourceMappingURL=")[0]).toContain(`import deck from "/@fs${await realpath(deckModule)}"`);
          }
          served.push(body);
        }
        const { credential } = previewCredential(navigation, () => storage, (clean) => { navigation.hash = clean.hash; });
        expect(credential).toMatch(/^[a-f0-9]{64}$/);
        expect(navigation.hash).toBe("");
        const ask = (path: string, options: RequestInit): Promise<Response> => {
          const headers = new Headers(options.headers);
          headers.set("Sec-Fetch-Site", "same-origin");
          return fetch(`${navigation.origin}${path}`, { ...options, headers });
        };
        await expect(devServerSecrets(credential, ask).read("mactsApiKey")).resolves.toBe(SENTINEL);
        const { credential: afterReload } = previewCredential(navigation, () => storage, () => { throw new Error("No fragment to scrub on reload."); });
        await expect(devServerSecrets(afterReload, ask).read("mactsApiKey")).resolves.toBe(SENTINEL);
        expect(served.join("\n")).not.toContain(credential);
      } finally {
        await server.close();
      }

      const written = [...(await filesUnder(project)), ...(await filesUnder(server.config.root)), ...(await filesUnder(server.config.cacheDir))];
      expect(served.join("\n")).not.toContain(SENTINEL);
      expect(await filesHolding(written, SENTINEL)).toEqual([]);
      const [credential] = tab.values();
      if (credential === undefined) throw new Error("No credential was saved for reload.");
      expect(await filesHolding(written, credential)).toEqual([]);
    });
  });

  it("refuses a request for a secret from a page on another host name, though the browser marks it same-origin", async () => {
    await withTemporaryProject(async (project) => {
      const deckModule = join(project, "deck.ts");
      await writeFile(deckModule, "export default { kind: \"deck\" };\n");
      const launch = previewLaunch();
      const server = await startDevServer({ deckModule, secretStore: store, open: launch.open, port: 0 });
      try {
        const address = server.httpServer?.address() as AddressInfo;
        const port = String(address.port);
        const authorization = `Bearer ${new URLSearchParams(launch.url().hash.slice(1)).get(PREVIEW_FIELD) ?? ""}`;
        const rebound = await getAs(address, "/__liquideck/secrets/mactsApiKey", {
          Host: `attacker.example:${port}`,
          "Sec-Fetch-Site": "same-origin",
          Authorization: authorization,
        });
        expect(rebound.status).toBe(403);
        expect(rebound.body).not.toContain(SENTINEL);

        const page = await getAs(address, "/__liquideck/secrets/mactsApiKey", { Host: `127.0.0.1:${port}`, "Sec-Fetch-Site": "same-origin", Authorization: authorization });
        expect(page).toEqual({ status: 200, body: SENTINEL });
      } finally {
        await server.close();
      }
    });
  });

  it("keeps the store and private launch files out of Vite's file serving even under the project or an alias", async () => {
    await withTemporaryProject(async (project) => {
      const directory = join(project, ".config/liquideck");
      const relocated = join(project, "relocated");
      const launchDirectory = await mkdtemp(join(project, "liquideck-preview-"));
      const launcher = join(launchDirectory, "preview.html");
      const dotenv = join(project, ".env");
      const name = "mactsApiKey";
      // The user's store keeps each exact name in a `v1-` hex file.
      const entry = (secret: string): string => `v1-${Buffer.from(secret, "ascii").toString("hex")}`;
      await mkdir(directory, { recursive: true });
      await mkdir(relocated, { mode: 0o700 });
      await writeFile(join(relocated, entry(name)), SENTINEL, { mode: 0o600 });
      await writeFile(launcher, SENTINEL, { mode: 0o600 });
      await mkdir(join(relocated, entry("trapped")));
      await writeFile(dotenv, `TEST_VALUE=${SENTINEL}`, { mode: 0o600 });
      await symlink(relocated, join(directory, "secrets"));
      await symlink(join(relocated, entry(name)), join(project, "alias"));
      await symlink(launcher, join(project, "launch-alias"));
      const deckModule = join(project, "deck.ts");
      await writeFile(deckModule, "export default { kind: \"deck\" };\n");
      vi.stubEnv("HOME", project);
      try {
        const launch = previewLaunch();
        const server = await startDevServer({ deckModule, secretStore: userSecrets, open: launch.open, port: 0 });
        try {
          const address = server.httpServer?.address() as AddressInfo;
          for (const file of [join(directory, "secrets", entry(name)), join(relocated, entry(name)), join(project, "alias"), launcher, join(project, "launch-alias"), dotenv]) {
            for (const query of ["", "?raw&import"]) {
              const response = await getAs(address, `/@fs${file}${query}`, {});
              expect(response.status, `${file}${query}`).toBe(403);
              expect(response.body, file).not.toContain(SENTINEL);
            }
          }
          const authorization = `Bearer ${new URLSearchParams(launch.url().hash.slice(1)).get(PREVIEW_FIELD) ?? ""}`;
          const answer = await getAs(address, `/__liquideck/secrets/${name}`, { "Sec-Fetch-Site": "same-origin", Authorization: authorization });
          expect(answer).toEqual({ status: 200, body: SENTINEL });
          // A file under the old raw-name format is never read, even for the authorized
          // preview: the page gets the ordinary instruction to store the secret.
          await writeFile(join(relocated, "legacyKey"), SENTINEL, { mode: 0o600 });
          const legacy = await getAs(address, "/__liquideck/secrets/legacyKey", { "Sec-Fetch-Site": "same-origin", Authorization: authorization });
          expect(legacy).toEqual({
            status: 404,
            body: "Copy it, then run `pbpaste | pnpm exec liquideck-secrets set legacyKey` in the deck's project.",
          });
          const trapped = await getAs(address, "/__liquideck/secrets/trapped", { "Sec-Fetch-Site": "same-origin", Authorization: authorization });
          expect(trapped.status).toBe(500);
          expect(trapped.body).toContain("Secret file must be a regular file with exactly one link");
        } finally {
          await server.close();
        }
      } finally {
        vi.unstubAllEnvs();
      }
    });
  });
});
