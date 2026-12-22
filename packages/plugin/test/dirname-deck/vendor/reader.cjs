/**
 * A CommonJS dependency that finds its own data file through `__dirname` and
 * `__filename`, the way a native-helper wrapper finds its binary.
 */
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

module.exports = {
  beside: readFileSync(join(__dirname, "data.txt"), "utf8").trim(),
  ownPath: __filename,
};
