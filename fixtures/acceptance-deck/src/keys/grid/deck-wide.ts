/**
 * The grid with one armed state for the whole deck: arming any key disarms
 * every other, so at most one operation is ever waiting for its second tap.
 */
import { columns } from "@liquideck/core";
import { LISTS, OPS_IN_ORDER, armedState, opKey } from "./ops.js";

const armed = armedState();

export const deckWide = columns(0, 0, LISTS.map((list) => OPS_IN_ORDER.map((op) => opKey(list, op, armed))));
