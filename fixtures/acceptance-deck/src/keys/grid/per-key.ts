/**
 * The grid with state per key: each key makes its own armed state, so any
 * number of keys can be armed at once and none affects another.
 */
import { columns, type Key } from "@liquideck/core";
import type { List } from "../../sources/omnifocus.js";
import { LISTS, OPS_IN_ORDER, armedState, opKey, type Op } from "./ops.js";

/** A key that owns its armed state: a higher-order key. */
const ownArmedKey = (list: List, op: Op): Key => opKey(list, op, armedState());

export const perKey = columns(0, 0, LISTS.map((list) => OPS_IN_ORDER.map((op) => ownArmedKey(list, op))));
