/** A CommonJS dependency whose `__dirname` data file is absent. */
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

module.exports = { beside: readFileSync(join(__dirname, "absent.txt"), "utf8") };
