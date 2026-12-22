/** Top-level `this` is `exports`, as in a UMD header or a hand-written alias. */
module.exports.value = [this === module.exports, typeof __dirname].join(",");
