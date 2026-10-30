import streamDeck from "@elgato/streamdeck";

import { Slot } from "./actions/slot";

// Trace logging: every message between Stream Deck and the plugin lands in the plugin's logs
// folder, which is the only place to see the coordinates the app assigned to each instance.
streamDeck.logger.setLevel("trace");

streamDeck.actions.registerAction(new Slot());

streamDeck.connect();
