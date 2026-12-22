/** The browser side of secret delivery, including the tab's authority across reloads. */

import type { SecretStore } from "@liquideck/core";

import { PREVIEW_FIELD, SECRETS_PATH } from "../preview-protocol.js";

/** Session storage scopes a launch credential to this origin and browsing session. */
const STORAGE_KEY = "liquideck:preview";

/** A 256-bit credential encoded in lowercase hexadecimal. */
const LAUNCH_CREDENTIAL = /^[a-f0-9]{64}$/;

/** The current page's access and whether the browser permits saving it for reload. */
interface PreviewAccess {
  readonly credential: string | undefined;
  readonly storageAvailable: boolean;
}

/**
 * Load the credential delivered in the launch URL's fragment, which the
 * browser keeps out of HTTP. Remove it from the address bar and keep it
 * in the tab's session storage so an ordinary or Vite-triggered reload
 * can still read secrets. A browser that denies storage can still use the
 * credential in this document, and a preview with no credential can still draw.
 *
 * @param url - The current page URL.
 * @param storage - Access the tab's session storage, whose getter can itself throw.
 * @param replaceUrl - Replace the current history entry without navigating.
 * @internal
 */
export function previewCredential(url: URL, storage: () => Pick<Storage, "getItem" | "setItem">, replaceUrl: (url: URL) => void): PreviewAccess {
  const supplied = new URLSearchParams(url.hash.slice(1)).get(PREVIEW_FIELD);
  const credential = supplied !== null && LAUNCH_CREDENTIAL.test(supplied) ? supplied : undefined;
  if (credential !== undefined) {
    const clean = new URL(url);
    clean.hash = "";
    replaceUrl(clean);
  }
  try {
    const tab = storage();
    if (credential !== undefined) {
      tab.setItem(STORAGE_KEY, credential);
      return { credential, storageAvailable: true };
    }
    return { credential: tab.getItem(STORAGE_KEY) ?? undefined, storageAvailable: true };
  } catch {
    return { credential, storageAvailable: false };
  }
}

/**
 * Ask the live dev server each time a source or action reads the store. The
 * browser sends the credential explicitly to this origin's secret route,
 * so another server listening on a different loopback port gets no cookie
 * or other automatically attached credential.
 *
 * @param credential - Authority delivered to this tab by the simulator launch.
 * @param ask - The browser's fetch, replaceable when testing the protocol.
 * @internal
 */
export function devServerSecrets(credential: string | undefined, ask: (path: string, options: RequestInit) => Promise<Response> = fetch): SecretStore {
  /** How the server last said to store a missing secret, by name. */
  const howTo = new Map<string, string>();
  return {
    read: async (name) => {
      const response = await ask(`${SECRETS_PATH}${encodeURIComponent(name)}`, {
        ...(credential === undefined ? {} : { headers: { Authorization: `Bearer ${credential}` } }),
        cache: "no-store",
        credentials: "omit",
        mode: "same-origin",
        redirect: "error",
      });
      const body = await response.text();
      if (response.status === 404) {
        howTo.set(name, body);
        return undefined;
      }
      if (!response.ok) {
        throw new Error(`the dev server could not read it: ${body}`);
      }
      return body;
    },
    howToStore: (name) => howTo.get(name) ?? "",
  };
}
