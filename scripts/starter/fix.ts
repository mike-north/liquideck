/**
 * Command-line entry point that writes deck-kit's starter.
 *
 * Usage: `node scripts/starter/fix.ts`
 *
 * Replaces deck-kit's starter with what `fixtures/counter-only` and this
 * checkout's framework versions make. The release's `version-packages`
 * script runs it after `changeset version`, so the starter names the
 * versions being released.
 */
import { fileURLToPath } from "node:url";

import { STARTER_DIR, STARTER_FIXTURE, writeStarter } from "./starter.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
await writeStarter(root);
console.log(`starter: wrote ${STARTER_DIR} from fixtures/${STARTER_FIXTURE}.`);
