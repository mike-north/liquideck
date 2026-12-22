/**
 * A key that shows another page. It only fires, and changes no UI state, so
 * one key may sit in two places; `goTo` makes a fresh one each call anyway.
 */
import { Words, key, showPage } from "@liquideck/core";
import { roles } from "../roles.js";

export const goTo = (name: string) =>
  key({
    role: roles.page,
    show: () => <Words text={name} size="small" />,
    tap: showPage(name),
  });
