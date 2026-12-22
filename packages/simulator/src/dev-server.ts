/**
 * The dev server: the simulator's page served for a user project's deck.
 *
 * A Vite dev server rooted at the simulator's own compiled page, with
 * `liquideck:deck` aliased to the project's deck module so the page's
 * bootstrap can import it. Vite serves the project's TypeScript and JSX
 * directly, so a change to a key or the deck reloads the page. It also answers
 * the page's requests for the secrets the deck's sources declare, from
 * the user's store (see `dev-secrets.ts`).
 * Native stand-ins fill gaps in Vite's browser module graph.
 *
 * It owns the loopback listener before handing a credential to an isolated
 * browser. The user can also open the printed address for a preview without
 * stored secrets.
 */

import { randomBytes } from "node:crypto";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { SecretStore } from "@liquideck/core";
import { createServer, searchForWorkspaceRoot } from "vite";
import type { ViteDevServer } from "vite";

import { disabledSecrets, secretsRoute } from "./dev-secrets.js";
import { PAGE_HTML } from "./page/html.js";
import { previewModules } from "./preview-modules.js";
import { PREVIEW_FIELD } from "./preview-protocol.js";
import { privateStoreFiles } from "./private-store-files.js";

/**
 * The compiled page directory, where `main.js` lives. Written from the
 * package root, so it is the same directory whether this module runs
 * compiled from `dist/` or from `src/` in a test.
 */
const pageRoot = fileURLToPath(new URL("../dist/page/", import.meta.url));

/** This package's directory, which the page imports the library from. */
const packageRoot = fileURLToPath(new URL("../", import.meta.url));

/**
 * What the dev server serves and how a preview tab receives access.
 * @internal
 */
export interface DevServerOptions {
  /** Absolute path of the user project's deck module: one whose default export is a `Deck`. */
  readonly deckModule: string;
  /** The user's secret store, which the page's sources read through the server. */
  readonly secretStore: SecretStore;
  /** Private navigation for the launcher's tab, or `false` for a headless run. */
  readonly open: false | ((url: URL) => Promise<void>);
  /** The port to listen on; Vite's default when absent, and `0` for any free one. */
  readonly port?: number;
}

/**
 * No deck module is at the path the user gave.
 * @internal
 */
export class MissingDeckModuleError extends Error {
  /** @param path - The absolute path that resolved to nothing. */
  constructor(path: string) {
    super(`There is no deck module at ${path}.`);
    this.name = "MissingDeckModuleError";
  }
}

/**
 * Start the dev server for a deck module.
 *
 * @param options - The deck module, the secret store, and whether to open
 * the browser.
 * @returns The listening server.
 * @throws {@link MissingDeckModuleError} when Vite finds no module at the path.
 * @internal
 */
export async function startDevServer(options: DevServerOptions): Promise<ViteDevServer> {
  const credential = randomBytes(32).toString("hex");
  const project = dirname(options.deckModule);
  const server = await createServer({
    configFile: false,
    root: pageRoot,
    appType: "custom",
    publicDir: false,
    logLevel: options.open ? "info" : "silent",
    plugins: [privateStoreFiles(process.env["HOME"]), previewModules(options.deckModule)],
    resolve: { alias: { "liquideck:deck": options.deckModule } },
    // The page and the deck must share one copy of core, which is how the page
    // knows a deck made by `defineDeck`. Left to itself, Vite finds core while
    // the first page of a new project loads and pre-bundles it for the deck
    // after the page already has the plain copy, for as long as the server runs.
    optimizeDeps: { exclude: ["@liquideck/core"] },
    server: {
      // Loopback only, with Vite's host check left on (no `allowedHosts: true`,
      // no HTTPS): it is what refuses a rebound host the secrets route would not.
      // The browser must use the same address, even when another process listens on IPv6.
      host: "127.0.0.1",
      ...(options.port === undefined ? {} : { port: options.port }),
      fs: { allow: [pageRoot, packageRoot, project, searchForWorkspaceRoot(project)] },
    },
  });

  // Vite's own resolver decides, so every form it serves is accepted: a file, a path without its extension, a folder's index.
  if (await server.environments.client.pluginContainer.resolveId(options.deckModule) === null) {
    await server.close();
    throw new MissingDeckModuleError(options.deckModule);
  }

  server.middlewares.use(secretsRoute(options.secretStore, credential));

  // With `appType: "custom"` Vite serves no HTML itself; `/` is this page.
  server.middlewares.use((request, response, next) => {
    if (request.url !== "/" && request.url !== "/index.html") {
      next();
      return;
    }
    server.transformIndexHtml("/", PAGE_HTML).then(
      (html) => {
        response.setHeader("Content-Type", "text/html");
        response.setHeader("Referrer-Policy", "no-referrer");
        response.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
        response.end(html);
      },
      (error: unknown) => {
        next(error);
      },
    );
  });

  try {
    await server.listen();
  } catch (error: unknown) {
    await server.close();
    throw error;
  }

  if (options.open !== false) {
    server.printUrls();
    const local = server.resolvedUrls?.local[0];
    if (local === undefined) {
      await server.close();
      throw new Error("The simulator has no loopback preview URL.");
    }
    const url = new URL(local);
    const usesStoredSecrets = options.secretStore !== disabledSecrets;
    if (usesStoredSecrets) url.hash = new URLSearchParams({ [PREVIEW_FIELD]: credential }).toString();
    try {
      await options.open(url);
    } catch {
      // Browser and OS errors may include the private URL. Print our own recovery steps.
      console.warn(usesStoredSecrets
        ? `Could not open the simulator in an isolated Google Chrome window. Open ${local} for a preview without stored secrets. To use stored secrets, make sure Google Chrome is installed in /Applications and restart the simulator. Use --no-secrets to run with an empty store.`
        : `Could not open the simulator in the default browser. Open ${local} in your browser.`);
    }
  }
  return server;
}
