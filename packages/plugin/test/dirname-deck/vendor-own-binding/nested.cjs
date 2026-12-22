/** A binding inside a function is its own; the file never uses the wrapper's name. */
function f(__dirname) { return __dirname; }
module.exports = { value: f("own") };
