/** CommonJS that reassigns `__dirname`, as Node allows for the wrapper's parameter. */
const path = require("node:path");
__dirname = path.resolve(__dirname, "..");
module.exports = { value: __dirname };
