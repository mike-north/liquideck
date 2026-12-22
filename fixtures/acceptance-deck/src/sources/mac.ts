/**
 * The Mac: opening apps, folders and windows, and sounds.
 */
import { action, defineActions } from "@liquideck/core";
import { mac } from "./clients.js";

export const { openApp, newWindow, openUrl, openFolder, newFinderWindow, playSound } = defineActions({
  openApp: action((bundleId: string) => mac.open(bundleId)),
  newWindow: action((bundleId: string) => mac.newWindow(bundleId)),
  openUrl: action((url: string) => mac.openUrl(url)),
  openFolder: action((path: string) => mac.openFolder(path, false)),
  newFinderWindow: action((path: string) => mac.openFolder(path, true)),
  playSound: action((name: string) => mac.playSound(name)),
});
