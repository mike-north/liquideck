/**
 * What the deck's style calls each kind of key, as typed values: a key
 * names its role with `roles.launcher`, so a misspelt role does not compile.
 */
import { defineRoles } from "@liquideck/core";

export const roles = defineRoles("launcher", "shortcut", "clock", "claude", "claudeNeedsMe", "omnifocus", "light", "scene", "night", "focus", "page", "gauge");
