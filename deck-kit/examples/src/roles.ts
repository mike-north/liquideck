/**
 * What the deck's style calls each kind of control. A key names its role
 * as `roles.omnifocus`, so a misspelt role does not compile.
 */
import { defineRoles } from "@liquideck/core";

export const roles = defineRoles("omnifocus", "focus", "night", "page");
