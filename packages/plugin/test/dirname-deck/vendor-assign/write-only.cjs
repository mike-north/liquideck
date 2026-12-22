/** CommonJS that only writes `__dirname`, never reads it. */
__dirname = "written";
module.exports = { value: "no-throw" };
