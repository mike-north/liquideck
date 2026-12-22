/** A top-level `var` redeclares the wrapper parameter and keeps its value, as under Node. */
if (typeof __dirname === "undefined") { var __dirname = "/fallback"; }
exports.value = __dirname;
