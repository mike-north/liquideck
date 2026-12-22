/** Typeless package: a lexical redeclaration of a wrapper variable makes Node 24 load this as ESM. */
const module = { k: typeof __dirname };
globalThis.dirnameProbe = module.k;
