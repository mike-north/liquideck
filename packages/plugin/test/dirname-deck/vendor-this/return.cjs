/** Top-level `return` is legal in CommonJS. */
module.exports = { value: __dirname };
if (true) return;
module.exports = { value: "unreachable" };
