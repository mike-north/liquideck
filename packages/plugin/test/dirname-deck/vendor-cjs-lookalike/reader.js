/*
  import { shown } from "a-comment";
*/
const kinds = {
  export: 95,
  import: 102,
};
const generated = `
export default 1;`;
module.exports = { value: __dirname + kinds.export + generated.length };
