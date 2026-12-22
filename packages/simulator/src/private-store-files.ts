/** Keep the secret store and private browser launch files out of Vite's file serving. */

import { realpathSync } from "node:fs";
import { isAbsolute, join, sep } from "node:path";

import type { Plugin } from "vite";

/** The same location `@liquideck/secrets` resolves from the launching environment. */
const STORE_PATH = ".config/liquideck/secrets";

/** The launcher puts each preview's private browser state under this directory prefix. @internal */
export const PREVIEW_DIRECTORY_PREFIX = "liquideck-preview-";

/** Refuse private paths by name even before their canonical targets exist. */
const PRIVATE_PATH = new RegExp(`(?:^|/)(?:\\.config/liquideck/secrets(?:/|$)|${PREVIEW_DIRECTORY_PREFIX}[^/]*(?:/|$))`, "i");

/** Resolve aliases and the on-disk spelling, including on case-insensitive volumes. */
function canonicalPath(path: string): string | undefined {
  try {
    return realpathSync.native(path);
  } catch {
    // A path that does not resolve cannot serve file contents through Vite.
    return undefined;
  }
}

/**
 * Exclude the store and private launch directories even if an allowed
 * workspace includes the launching user's home, temporary directory, or an alias.
 * Vite's deny glob normally checks the requested path without following
 * symlinks. Extend that same check so both static files and transforms
 * reject aliases, including when the store directory itself is a link.
 * @internal
 */
export function privateStoreFiles(home: string | undefined): Plugin {
  const store = home !== undefined && isAbsolute(home) ? join(home, STORE_PATH) : undefined;
  return {
    name: "liquideck:private-store-files",
    configResolved(config) {
      // Vite's shared static and transform policy. Fail startup if a Vite
      // upgrade moves it, so canonical-path checks cannot silently disappear.
      if (!("fsDenyGlob" in config) || typeof config.fsDenyGlob !== "function") {
        throw new Error("Vite's private-file denial policy is unavailable.");
      }
      const deniedByVite = config.fsDenyGlob as (path: string) => boolean;
      // Supplying fs.deny would replace Vite's default protections for private files.
      const denied = (path: string): boolean => PRIVATE_PATH.test(path) || deniedByVite(path);
      config.fsDenyGlob = (path: string): boolean => {
        if (denied(path)) {
          return true;
        }
        const target = canonicalPath(path);
        if (target === undefined) {
          return false;
        }
        const protectedDirectory = store === undefined ? undefined : canonicalPath(store)?.toLowerCase();
        const location = target.toLowerCase();
        return denied(target) || (protectedDirectory !== undefined && (location === protectedDirectory || location.startsWith(`${protectedDirectory}${sep}`)));
      };
    },
  };
}
