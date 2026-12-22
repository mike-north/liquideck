/** ESM syntax under a "type": "commonjs" scope: Node cannot load it, esbuild bundles it as ESM. */
export const where = typeof __dirname === "undefined" ? "esm" : "cjs";
export const value = where;
