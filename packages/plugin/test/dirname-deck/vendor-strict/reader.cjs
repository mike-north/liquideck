"use strict";
/** A CommonJS file that starts with a directive: strict mode makes a block-level function local to the block. */
if (true) { function f() {} }
module.exports = { value: typeof f + (typeof __dirname === "string" ? "" : "!") };
