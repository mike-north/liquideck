/** Reading fingerprints follow fixed declarations and refuse unprovable captures. */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vitest";
import { readingIdentities } from "../../src/live/reaction-identity.js";

const cleanup: string[] = [];
afterEach(async () => {for (const path of cleanup.splice(0)) await rm(path,{recursive:true,force:true});});
/** Analyze every authored module, including reactions inside imported factories. */
async function fingerprints(files: Readonly<Record<string,string>>): Promise<readonly (string|undefined)[]> {
  const scratch=fileURLToPath(new URL("../../../../scratch/",import.meta.url));
  await mkdir(scratch,{recursive:true}); const root=await mkdtemp(join(scratch,"fixed-captures-"));cleanup.push(root);
  for (const [name,text] of Object.entries(files)) await writeFile(join(root,name),text);
  const identities=readingIdentities(join(root,"deck.ts")); const found:(string|undefined)[]=[];
  for (const name of Object.keys(files).filter(name=>name.endsWith(".ts"))) {
    const stamped=identities.stamp(join(root,name));
    for (const match of stamped?.matchAll(/liquideck\.reaction-reading\*\/\s+("([a-f0-9]+)"|undefined)/gu)??[]) found.push(match[2]);
  }
  return found;
}

const HEAD=`import {reaction,defineSource,defineFeed,defineKeptSource} from "@liquideck/core";\n`;
const SRC=`const source=defineSource({name:"count",shape:{n:"integer"},fetch:async()=>({n:5})});\n`;
const cases: Readonly<Record<string, (v: number) => Record<string, string>>> = {
  "record extraction": v => ({ "deck.ts": HEAD + SRC + `const config = { limit: ${String(v)} }; const { limit } = config;\nexport const r = reaction({name:'r', read: view => (view.data(source).value?.n ?? 0) > limit ? 'on' : undefined, enter: []});` }),
  "list extraction": v => ({ "deck.ts": HEAD + SRC + `const [limit] = [${String(v)}];\nexport const r = reaction({name:'r', read: view => (view.data(source).value?.n ?? 0) > limit ? 'on' : undefined, enter: []});` }),
  "imported extraction": v => ({ "cfg.ts": `export const { limit } = { limit: ${String(v)} };\n`, "deck.ts": HEAD + SRC + `import { limit } from './cfg.js';\nexport const r = reaction({name:'r', read: view => (view.data(source).value?.n ?? 0) > limit ? 'on' : undefined, enter: []});` }),
  "enclosing argument": v => ({ "deck.ts": HEAD + SRC + `function over(limit: number) { return reaction({name:'r', read: view => (view.data(source).value?.n ?? 0) > limit ? 'on' : undefined, enter: []}); }\nexport const r = over(${String(v)});` }),
  "enclosing default": v => ({ "deck.ts": HEAD + SRC + `function over(limit = ${String(v)}) { return reaction({name:'r', read: view => (view.data(source).value?.n ?? 0) > limit ? 'on' : undefined, enter: []}); }\nexport const r = over();` }),
  "reassigned let": v => ({ "deck.ts": HEAD + SRC + `let limit = 1; limit = ${String(v)};\nexport const r = reaction({name:'r', read: view => (view.data(source).value?.n ?? 0) > limit ? 'on' : undefined, enter: []});` }),
  "limit: property mutation": v => ({ "deck.ts": HEAD + SRC + `const config: { limit?: number } = {}; config.limit = ${String(v)};\nexport const r = reaction({name:'r', read: view => (view.data(source).value?.n ?? 0) > (config.limit ?? 0) ? 'on' : undefined, enter: []});` }),
  "quoted unicode field": v => ({ "deck.ts": HEAD + `const source = defineSource({name:'count', "\\u0073hape":{n:'${v === 3 ? "integer" : "string"}'}, fetch:async()=>({n:5})} as never);\nexport const r = reaction({name:'r', read: view => typeof view.data(source).value?.n === 'number' ? 'on' : undefined, enter: []});` }),
  "unicode identifier field": v => ({ "deck.ts": HEAD + `const source = defineSource({name:'count', \\u0073hape:{n:'${v === 3 ? "integer" : "string"}'}, fetch:async()=>({n:5})});\nexport const r = reaction({name:'r', read: view => typeof view.data(source).value?.n === 'number' ? 'on' : undefined, enter: []});` }),
  "unresolved path": v => ({ "cfg.ts": `export const limit = ${String(v)};\n`, "deck.ts": HEAD + SRC + `import { limit } from './cfg';\nexport const r = reaction({name:'r', read: view => (view.data(source).value?.n ?? 0) > limit ? 'on' : undefined, enter: []});` }),
  "JSON constant": v => ({ "cfg.json": JSON.stringify({ limit: v }), "deck.ts": HEAD + SRC + `import cfg from './cfg.json' with { type: 'json' };\nexport const r = reaction({name:'r', read: view => (view.data(source).value?.n ?? 0) > cfg.limit ? 'on' : undefined, enter: []});` }),
  "quoted unicode field without assertion": v => ({ "deck.ts": HEAD + `const source = defineSource({name:'count', "\\u0073hape":{n:'${v === 3 ? "integer" : "string"}'}, fetch:async()=>({n:5})});\nexport const r = reaction({name:'r', read: view => typeof view.data(source).value?.n === 'number' ? 'on' : undefined, enter: []});` }),
  "quoted hex field": v => ({ "deck.ts": HEAD + `const source = defineFeed({name:'f', shape:{n:'integer'}, "k\\x65ep": ${String(v)}, connect:async()=>{}});\nexport const r = reaction({name:'r', read: view => (view.data(source).value?.length ?? 0) > 2 ? 'on' : undefined, enter: []});` }),
  "extracted source": v => ({ "deck.ts": HEAD + `const { source } = { source: defineSource({name:'count', shape:{n:'${v === 3 ? "integer" : "number"}'}, fetch:async()=>({n:5})}) };\nexport const r = reaction({name:'r', read: view => view.data(source).value?.n === 1 ? 'on' : undefined, enter: []});` }),
  "imported enclosing argument": v => ({ "make.ts": `import { reaction, defineSource } from '@liquideck/core';\nconst source = defineSource({name:'count', shape:{n:'integer'}, fetch:async()=>({n:5})});\nexport function over(name: string, limit: number) { return reaction({name, read: view => (view.data(source).value?.n ?? 0) > limit ? 'on' : undefined, enter: []}); }\n`, "deck.ts": `import { over } from './make.js';\nexport const r = over('r', ${String(v)});` }),
  "literal capture": v => ({ "deck.ts": HEAD + SRC + `const limit = ${String(v)};\nexport const r = reaction({name:'r', read: view => (view.data(source).value?.n ?? 0) > limit ? 'on' : undefined, enter: []});` }),
  "core namespace factory": v => ({ "deck.ts": `import * as core from '@liquideck/core';\nconst source = core.defineSource({name:'count', shape:{n:'${v === 3 ? "integer" : "number"}'}, fetch:async()=>({n:5})});\nexport const r = core.reaction({name:'r', read: view => view.data(source).value?.n === 1 ? 'on' : undefined, enter: []});` }),
  "factory alias": v => ({ "deck.ts": `import { reaction, defineSource as ds } from '@liquideck/core';\nconst source = ds({name:'count', shape:{n:'${v === 3 ? "integer" : "number"}'}, fetch:async()=>({n:5})});\nexport const r = reaction({name:'r', read: view => view.data(source).value?.n === 1 ? 'on' : undefined, enter: []});` }),
  "factory reexport": v => ({ "lib.ts": `export { defineSource } from '@liquideck/core';\n`, "deck.ts": `import { reaction } from '@liquideck/core'; import { defineSource } from './lib.js';\nconst source = defineSource({name:'count', shape:{n:'${v === 3 ? "integer" : "number"}'}, fetch:async()=>({n:5})});\nexport const r = reaction({name:'r', read: view => view.data(source).value?.n === 1 ? 'on' : undefined, enter: []});` }),
  "imported source": v => ({ "src.ts": `import { defineSource } from '@liquideck/core';\nexport const source = defineSource({name:'count', shape:{n:'${v === 3 ? "integer" : "number"}'}, fetch:async()=>({n:5})});\n`, "deck.ts": `import { reaction } from '@liquideck/core'; import { source } from './src.js';\nexport const r = reaction({name:'r', read: view => view.data(source).value?.n === 1 ? 'on' : undefined, enter: []});` }),
  "user namespace": v => ({ "cfg.ts": `export const limit = ${String(v)};\n`, "deck.ts": HEAD + SRC + `import * as cfg from './cfg.js';\nexport const r = reaction({name:'r', read: view => (view.data(source).value?.n ?? 0) > cfg.limit ? 'on' : undefined, enter: []});` }),
  "nested shorthand": v => ({ "deck.ts": HEAD + `const n = '${v === 3 ? "integer" : "number"}' as const; const shape = { n };\nconst source = defineSource({name:'count', shape, fetch:async()=>({n:5})});\nexport const r = reaction({name:'r', read: view => view.data(source).value?.n === 1 ? 'on' : undefined, enter: []});` }),
  "enum member": v => ({ "deck.ts": HEAD + SRC + `enum Limit { Value = ${String(v)} }\nexport const r = reaction({name:'r', read: view => (view.data(source).value?.n ?? 0) > Limit.Value ? 'on' : undefined, enter: []});` }),
  "helper default": v => ({ "deck.ts": HEAD + SRC + `const LIMIT = ${String(v)}; const over = (n: number, limit = LIMIT) => n > limit;\nexport const r = reaction({name:'r', read: view => over(view.data(source).value?.n ?? 0) ? 'on' : undefined, enter: []});` }),
  "satisfies contract": v => ({ "deck.ts": `import { reaction, defineSource, type DataShape } from '@liquideck/core';\nconst shape = {n:'${v === 3 ? "integer" : "number"}'} as const satisfies DataShape;\nconst source = defineSource({name:'count', shape, fetch:async()=>({n:5})});\nexport const r = reaction({name:'r', read: view => view.data(source).value?.n === 1 ? 'on' : undefined, enter: []});` }),
  "spec binding": v => ({ "deck.ts": HEAD + SRC + `const limit = ${String(v)}; const spec = { name: 'r', read: (view: any) => (view.data(source).value?.n ?? 0) > limit ? 'on' as const : undefined, enter: [] };\nexport const r = reaction(spec);` }),
  "feed shorthand": v => ({ "deck.ts": HEAD + `const keep = ${String(v)};\nconst source = defineFeed({name:'f', shape:{n:'integer'}, keep, connect:async()=>{}});\nexport const r = reaction({name:'r', read: view => (view.data(source).value?.length ?? 0) > 2 ? 'on' : undefined, enter: []});` }),
  "kept constant": v => ({ "deck.ts": HEAD + `const INITIAL = { n: ${String(v)} };\nconst source = defineKeptSource({name:'k', shape:{n:'integer'}, initial: INITIAL});\nexport const r = reaction({name:'r', read: view => view.data(source).value?.n === 3 ? 'on' : undefined, enter: []});` }),
  "default import": v => ({ "cfg.ts": `export default ${String(v)};\n`, "deck.ts": HEAD + SRC + `import limit from './cfg.js';\nexport const r = reaction({name:'r', read: view => (view.data(source).value?.n ?? 0) > limit ? 'on' : undefined, enter: []});` }),
};
const unknown = new Set(["enclosing argument","enclosing default","reassigned let","unresolved path","imported enclosing argument"]);
it.each(Object.keys(cases))("analyses %s using fixed-capture rules",async name=>{
  const make=cases[name]; if(make===undefined)throw new Error("Missing identity case.");
  const before=await fingerprints(make(3));const after=await fingerprints(make(7));
  expect(before.length).toBeGreaterThan(0);expect(after).toHaveLength(before.length);
  if(unknown.has(name)) {expect(before.every(value=>value===undefined)).toBe(true);expect(after.every(value=>value===undefined)).toBe(true);}
  else {expect(before.every(value=>value!==undefined)).toBe(true);expect(after.every(value=>value!==undefined)).toBe(true);
    if(name==="limit: property mutation")expect(after).toEqual(before);else expect(after).not.toEqual(before);
  }
});
it("keeps unrelated reactions independent of an imported namespace",async()=>{
  const files=(n:number)=>({"cfg.ts":`export const limit=${String(n)};`,"deck.ts":HEAD+SRC+`
    import * as config from "./cfg.js";
    export const plain=reaction({name:"plain",read:view=>view.data(source).value?.n,enter:[]});
    export const selected=reaction({name:"selected",read:view=>(view.data(source).value?.n??0)>config.limit?"on":undefined,enter:[]});`});
  const before=await fingerprints(files(3));const after=await fingerprints(files(7));
  expect(before).toHaveLength(2);expect(before.every(value=>value!==undefined)).toBe(true);expect(after.every(value=>value!==undefined)).toBe(true);
  expect(after[0]).toBe(before[0]);expect(after[1]).not.toBe(before[1]);
});
it.each(["let","var"])("refuses a captured %s even before a reassignment",async declaration=>{
  const values=await fingerprints({"deck.ts":HEAD+SRC+`${declaration} limit=3; export const selected=reaction({name:"selected",read:view=>view.data(source).value?.n===limit?"on":undefined,enter:[]});`});
  expect(values).toEqual([undefined]);
});
it("refuses a reassigned helper binding",async()=>{
  const values=await fingerprints({"deck.ts":HEAD+SRC+`function over(n:number){return n>3;} over=(n:number)=>n>7;
    export const selected=reaction({name:"selected",read:view=>over(view.data(source).value?.n??0)?"on":undefined,enter:[]});`});
  expect(values).toEqual([undefined]);
});

it("analyses a core namespace member inside the read",async()=>{
  const values=await fingerprints({"deck.ts":`import * as deck from "@liquideck/core";`+HEAD+SRC+`
    export const selected=reaction({name:"selected",read:view=>view.data(source).value?.n===deck.FRAME_MS?"on":undefined,enter:[]});`});
  expect(values).toHaveLength(1);expect(values[0]).toBeDefined();
});
