/** A CommonJS file with a line that starts with a dynamic import. */
const load = () =>
import("node:path");
module.exports = { value: [typeof load, __dirname].join(",") };
