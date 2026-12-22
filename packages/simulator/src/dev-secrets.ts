/**
 * Secrets on the dev run: how the page's sources get what the user stored.
 *
 * On the dev run the layout's own sources run in the browser, and a browser
 * cannot read the user's secret store, which is a file outside every
 * project. So the dev server reads the store and the page asks it, one
 * secret per request, on every refresh, as the deck reads the store itself.
 * The credential proves that the client received the private launch. The
 * explicitly disabled store can only answer with missing-secret guidance.
 * The browser's same-origin mark is a separate check against requests from
 * other sites. Vite's Host check must run first: a DNS-rebound origin can
 * send the browser's same-origin mark to a loopback server.
 */

import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

import { noSecrets, type SecretStore } from "@liquideck/core";

import { SECRETS_PATH } from "./preview-protocol.js";

/**
 * What a secret's name may be on the route: core's rule, letters and
 * digits starting with a letter, so no name can reach outside the store.
 */
const SECRET_NAME = /^[A-Za-z][A-Za-z0-9]{0,63}$/;

/**
 * The `--no-secrets` store uses core's empty read and explains the flag in
 * missing-secret diagnostics. Its fixed identity marks the only store that
 * may answer a same-origin request without a launch credential.
 * @internal
 */
export const disabledSecrets: SecretStore = Object.freeze({
  ...noSecrets,
  howToStore: () => "The simulator was started with --no-secrets, so no secret is stored for this run.",
});

/**
 * The dev server's half: middleware answering the page's requests for a
 * secret from the user's store. A stored value is the body of a 200; a
 * secret not stored is a 404 whose body is the store's sentence on how to
 * store it; anything not for this route is passed on.
 *
 * @param store - The user's secret store, or the empty store for `--no-secrets`.
 * @param credential - The server's per-launch credential, held only by the opened tab.
 * @returns Connect-style middleware for the dev server.
 * @internal
 */
export function secretsRoute(store: SecretStore, credential: string): (request: IncomingMessage, response: ServerResponse, next: () => void) => void {
  const expected = Buffer.from(`Bearer ${credential}`);
  return (request, response, next) => {
    const url = request.url ?? "";
    if (!url.startsWith(SECRETS_PATH)) {
      next();
      return;
    }
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Content-Type", "text/plain; charset=utf-8");
    const authorization = Buffer.from(request.headers.authorization ?? "");
    const authorized = store === disabledSecrets || (authorization.length === expected.length && timingSafeEqual(authorization, expected));
    if (request.method !== "GET" || request.headers["sec-fetch-site"] !== "same-origin" || !authorized) {
      response.statusCode = 403;
      response.end("The simulator's page alone may ask for a secret.");
      return;
    }
    // Secret names use only literal URL-safe characters. Encoded input has no meaning here.
    const name = url.slice(SECRETS_PATH.length);
    if (!SECRET_NAME.test(name)) {
      response.statusCode = 400;
      response.end(`${JSON.stringify(name)} is not a secret's name.`);
      return;
    }
    store.read(name).then(
      (value) => {
        if (value === undefined) {
          response.statusCode = 404;
          response.end(store.howToStore(name));
        } else {
          response.end(value);
        }
      },
      (error: unknown) => {
        response.statusCode = 500;
        response.end(error instanceof Error ? error.message : String(error));
      },
    );
  };
}
