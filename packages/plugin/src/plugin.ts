/**
 * The app-launched entry: connect the SDK to the stable shell. The installed
 * plugin contains no user deck or core; pack fixes its project folder and
 * profile in live.json. Only workers read the user's secret store.
 */
import { readFile } from "node:fs/promises";
import streamDeck, { type Manifest } from "@elgato/streamdeck";
import { connectElgatoSdk } from "./elgato.js";
import { KEY_ACTION_UUID, declaredProfilePath } from "./manifest.js";
import { startShell } from "./live/shell.js";
import { parseShellConfig } from "./live/live-folder.js";

const config = parseShellConfig(JSON.parse(await readFile(new URL("./live.json", import.meta.url), "utf8")));
const manifest = JSON.parse(await readFile(new URL("../manifest.json", import.meta.url), "utf8")) as Manifest;
await startShell(connectElgatoSdk(streamDeck, KEY_ACTION_UUID, declaredProfilePath(manifest), config.profileKey), { ...config, log: (line) => { streamDeck.logger.info(line); } });
await streamDeck.connect();
