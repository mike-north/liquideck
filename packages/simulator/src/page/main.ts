/**
 * The browser bootstrap: the code the simulator's page runs.
 *
 * It loads the user project's deck through the dev server's browser module
 * graph and mounts it in the live world. Native stand-ins report unavailable
 * operations. The live world and the mount's log protection read declared
 * secrets through one store, which asks the dev server using the tab's launch
 * credential. The live world is given no kept-data storage, so the deck's
 * kept sources live in memory for the page's life and a reload starts each
 * from its `initial`. The plugin's kept data belongs to a separate runtime.
 * The page's earlier error listener shows import or mount refusals. A user
 * project contributes only the deck.
 */

import deck from "liquideck:deck";
import { liveWorld } from "@liquideck/core";

import { mountDeckViewer } from "../deck-viewer.js";
import { devServerSecrets, previewCredential } from "./secrets.js";

const root = document.getElementById("deck");
if (root === null) {
  throw new Error("The simulator page has no #deck element to draw into.");
}
const { credential, storageAvailable } = previewCredential(new URL(location.href), () => sessionStorage, (url) => { history.replaceState(null, "", url); });
if (!storageAvailable) {
  const status = document.getElementById("preview-status");
  if (status !== null) {
    status.textContent = credential === undefined
      ? "The browser has blocked preview storage. If you need stored secrets, restart the simulator to open a new preview."
      : "The simulator can use stored secrets until this page reloads. Restart the simulator to open a preview with stored secrets again.";
    status.hidden = false;
  }
}
const secrets = devServerSecrets(credential);
mountDeckViewer(root, deck, { world: liveWorld({ secrets }) });
// The page can stop reporting startup errors once the deck area is mounted.
window.dispatchEvent(new Event("liquideck:preview-mounted"));
