/**
 * The launchers, Work row 2: each app's name in its colour; a tap opens or
 * fronts it, a hold opens a new window where that makes sense.
 */
import { Words, key, type Color, type Do } from "@liquideck/core";
import { newFinderWindow, newWindow, openApp, openFolder, openUrl } from "../sources/mac.js";
import { roles } from "../roles.js";

const launcher = (text: string, color: Color, tap: Do, hold?: Do) => key({ role: roles.launcher, show: () => <Words text={text} color={color} />, tap, hold });

export const launchers = [
  launcher("Ghostty", "#5e5ce6", openApp("com.mitchellh.ghostty"), newWindow("com.mitchellh.ghostty")),
  launcher("Code", "#0a84ff", openApp("com.microsoft.VSCode"), newWindow("com.microsoft.VSCode")),
  launcher("Chrome", "#ffd60a", openApp("com.google.Chrome"), newWindow("com.google.Chrome")),
  launcher("Slack", "#bf5af2", openApp("com.tinyspeck.slackmacgap")),
  launcher("Reviews", "#f5f5f7", openUrl("https://github.com/pulls/review-requested")),
  launcher("Zoom", "#2d8cff", openApp("us.zoom.xos")),
  launcher("Dev", "#40c8e0", openFolder("~/Development"), newFinderWindow("~/Development")),
  launcher("Activity", "#30d158", openApp("com.apple.ActivityMonitor")),
  launcher("1Pass", "#3b66bc", openApp("com.1password.1password")),
];
