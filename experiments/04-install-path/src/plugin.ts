import streamDeck from "@elgato/streamdeck";

import { IncrementCounter } from "./actions/increment-counter";
import { appendDeepLinkRecord, writeEnvironmentSnapshot } from "./experiment-log";

/**
 * Entry point of the experiment-04 throwaway plugin.
 *
 * On startup it records the process environment to the experiment folder (brief step 4), and it
 * logs every deep link it receives both to the SDK logger and to the experiment folder (step 3).
 */
streamDeck.logger.setLevel("trace");

try {
	const file = writeEnvironmentSnapshot();
	streamDeck.logger.info(`exp04: environment snapshot written to ${file}`);
} catch (err) {
	streamDeck.logger.error(`exp04: failed to write environment snapshot: ${String(err)}`);
}

streamDeck.system.onDidReceiveDeepLink((ev) => {
	const { href, path, query, fragment } = ev.url;
	streamDeck.logger.info(`exp04: deep link received href=${href} path=${path} query=${query} fragment=${fragment}`);
	appendDeepLinkRecord({ href, path, query, fragment, raw: ev.url });
});

streamDeck.actions.registerAction(new IncrementCounter());

streamDeck.connect();
