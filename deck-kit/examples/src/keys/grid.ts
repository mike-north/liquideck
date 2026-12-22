/**
 * The task grid three ways: four columns of three keys, one column per
 * list, one key per operation. The key is written once (./ops), and what is
 * coupled is decided only by where `armedState()` is called.
 */
import { columns, type Key } from "@liquideck/core";
import type { List } from "../sources/omnifocus.js";
import { LISTS, OPS_IN_ORDER, armedState, opKey, type Op } from "./ops.js";

/** Per key: each key makes its own armed state, so any number can be armed at once. */
const ownArmedKey = (list: List, op: Op): Key => opKey(list, op, armedState());
export const perKey = columns(0, 0, LISTS.map((list) => OPS_IN_ORDER.map((op) => ownArmedKey(list, op))));

/** Per column: a column's three keys share one state, so arming one disarms the others in its column. */
const column = (list: List) => {
  const armed = armedState();
  return OPS_IN_ORDER.map((op) => opKey(list, op, armed));
};
export const perColumn = columns(0, 0, LISTS.map(column));

/** Deck-wide: one state for the whole grid, so at most one key is armed. */
const armed = armedState();
export const deckWide = columns(0, 0, LISTS.map((list) => OPS_IN_ORDER.map((op) => opKey(list, op, armed))));
