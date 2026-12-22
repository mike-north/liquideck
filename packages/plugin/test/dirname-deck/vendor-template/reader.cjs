/** CommonJS building strings from multi-line template literals, whose newlines are content. */
const text = `a${
  "n"
}b
c${"n"}d`;
module.exports = { value: [text, typeof __dirname].join("|") };
