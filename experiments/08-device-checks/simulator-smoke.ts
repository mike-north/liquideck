/**
 * Start the simulator's dev server on the acceptance deck with an empty
 * sentinel secret store, never the user's: the same server
 * `liquideck-simulator` starts, minus `userSecrets`. Prints the URL and
 * keeps serving until killed.
 *
 * Usage: node experiments/08-device-checks/simulator-smoke.ts
 */
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const repo = join(import.meta.dirname, "..", "..");
const { startDevServer } = (await import(pathToFileURL(join(repo, "packages", "simulator", "dist", "dev-server.js")).href)) as typeof import("../../packages/simulator/src/dev-server.ts");
const sentinel = {
  read: (name: string) => { console.log(`secret-read ${name} -> (sentinel: nothing)`); return Promise.resolve(undefined); },
  howToStore: () => "The smoke test runs with a sentinel store that holds nothing.",
};
const server = await startDevServer({ deckModule: join(repo, "fixtures", "acceptance-deck", "src", "deck.ts"), secretStore: sentinel, open: false, port: 0 });
const address = server.httpServer?.address();
console.log(`READY http://localhost:${typeof address === "object" && address !== null ? String(address.port) : "?"}/`);
