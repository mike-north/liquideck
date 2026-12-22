/** Reading identity follows its dependencies, so unrelated effects cannot reset push history. */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vitest";
import { readingIdentities } from "../../src/live/reaction-identity.js";

const cleanup: string[] = [];
afterEach(async () => { for (const path of cleanup.splice(0)) await rm(path, { recursive: true, force: true }); });

/** Only syntax is inspected: this project never executes a source or action. */
async function fingerprint(read = "view.data(calendar).value?.on", effect = "first", declaration = "") {
  const scratch = fileURLToPath(new URL("../../../../scratch/", import.meta.url));
  await mkdir(scratch, { recursive: true });
  const root = await mkdtemp(join(scratch, "reading-identity-"));
  cleanup.push(root);
  const path = join(root, "deck.ts");
  await writeFile(path, `import { reaction as onEntry } from '@liquideck/core';
    const calendar = { name: 'calendar' };
    ${declaration}
    const current = view => ${read};
    const light = () => ${JSON.stringify(effect)};
    export const lights = onEntry({name:'lights', read:view => current(view), enter:light()});`);
  const identities = readingIdentities(path);
  return identities.stamp(path)?.match(/liquideck\.reaction-reading\*\/\s+"([a-f0-9]+)"/u)?.[1];
}

it("keeps a reading through unrelated effects and declarations", async () => {
  const original = await fingerprint();
  expect(original).toBeDefined();
  expect(await fingerprint(undefined, "second", "const unrelated = 123;")).toBe(original);
});

it("changes identity when the same read wrapper's helper derives a different item", async () => {
  expect(await fingerprint("view.data(calendar).value?.other")).not.toBe(await fingerprint());
});

it("changes identity when a captured constant changes", async () => {
  expect(await fingerprint("view.data(calendar).value?.on === expected", undefined, "const expected = true;")).not.toBe(await fingerprint("view.data(calendar).value?.on === expected", undefined, "const expected = false;"));
});

it("does not invent a reading identity for a function returned by an unresolved factory", async () => {
  const scratch = fileURLToPath(new URL("../../../../scratch/", import.meta.url));
  await mkdir(scratch, { recursive: true });
  const root = await mkdtemp(join(scratch, "reading-identity-"));
  cleanup.push(root);
  const path = join(root, "deck.ts");
  await writeFile(path, `import { reaction } from '@liquideck/core';
    const makeRead = () => view => view.now.getTime() > 0 ? 'on' : undefined;
    export const lights = reaction({ name: 'lights', read: makeRead(), enter: [] });`);
  expect(readingIdentities(path).stamp(path)).toContain("liquideck.reaction-reading*/ undefined");
});

/** Source transport details do not change the meaning of a derived item. */
async function contractIdentity(kind: string, name: string, shape: string, fetch = "1") {
  const root = await mkdtemp(join(fileURLToPath(new URL("../../../../scratch/", import.meta.url)), "contract-identity-"));
  cleanup.push(root);
  const path = join(root, "deck.ts");
  await writeFile(path, `import { reaction, defineSource, defineFeed, defineKeptSource } from '@liquideck/core';
    const source = ${kind}({name:${JSON.stringify(name)}, shape:${shape}, fetch:async()=>({n:${fetch}}), connect:async()=>{}, initial:{n:1}});
    export const mode = reaction({name:'mode', read:view=>view.data(source).value, enter:[]});`);
  return readingIdentities(path).stamp(path)?.match(/liquideck\.reaction-reading\*\/\s+"([a-f0-9]+)"/u)?.[1];
}

it.each(["name", "shape", "kind"])("changes the reading identity when a source's %s changes", async changed => {
  const before = await contractIdentity("defineSource", "count", '{n:"integer"}');
  const after = await contractIdentity(changed === "kind" ? "defineKeptSource" : "defineSource", changed === "name" ? "other" : "count", changed === "shape" ? '{n:"number"}' : '{n:"integer"}');
  expect(before).toBeDefined(); expect(after).not.toBe(before);
});
it("preserves the reading identity when only source transport changes", async () => {
  const before = await contractIdentity("defineSource", "count", '{n:"integer"}');
  expect(before).toBeDefined();
  expect(await contractIdentity("defineSource", "count", '{n:"integer"}', "2")).toBe(before);
});

/** Inspect source syntax in an isolated author project without evaluating it. */
async function authoredIdentity(declarations: string, read = "view.data(source).value", imports = "import { reaction, defineSource, defineFeed, defineKeptSource } from '@liquideck/core';") {
  const root = await mkdtemp(join(fileURLToPath(new URL("../../../../scratch/", import.meta.url)), "authored-identity-"));
  cleanup.push(root);
  const path = join(root, "deck.ts");
  await writeFile(path, `${imports}
    ${declarations}
    export const mode = reaction({name:'mode', read:view=>${read}, enter:[]});`);
  return readingIdentities(path).stamp(path)?.match(/liquideck\.reaction-reading\*\/\s+"([a-f0-9]+)"/u)?.[1];
}

it.each(["shape shorthand", "captured shorthand", "wrapper", "computed", "feed capacity", "kept initial", "spread"])("includes the meaning of %s in the reading", async variant => {
  const declaration = (value: number) => {
    switch (variant) {
      case "shape shorthand": return `const shape = {n:"${value === 1 ? "integer" : "number"}"} as const; const source = defineSource({name:"count", shape, fetch:async()=>({n:0})});`;
      case "captured shorthand": return `const limit = ${String(value)}; const over = (data)=>data.limit; const source = {}; `;
      case "wrapper": return `const wrap = (spec) => defineSource({...spec, shape:{n:"${value === 1 ? "integer" : "number"}"}, fetch:async()=>({n:0})}); const source = wrap({name:"count",shape:{n:"integer"}});`;
      case "computed": return `const source = defineSource({name:"count", ["shape"]:{n:"${value === 1 ? "integer" : "number"}"}, fetch:async()=>({n:0})});`;
      case "feed capacity": return `const source = defineFeed({name:"feed",shape:{n:"integer"},keep:${String(value)},connect:async()=>{}});`;
      case "kept initial": return `const source = defineKeptSource({name:"held",shape:{n:"integer"},initial:{n:${String(value)}}});`;
      default: return `const spec={name:"count",shape:{n:"${value === 1 ? "integer" : "number"}"},fetch:async()=>({n:0})}; const source = defineSource({...spec});`;
    }
  };
  const read = variant === "captured shorthand" ? "over({limit})" : undefined;
  const before = await authoredIdentity(declaration(1), read);
  const after = await authoredIdentity(declaration(2), read);
  expect(before).toBeDefined(); expect(after).toBeDefined(); expect(after).not.toBe(before);
});

it.each(["fetch secrets","feed secrets","feed connection"])("excludes direct source transport changes: %s",async field=>{
  const declaration=(n:number)=>field==="fetch secrets"
    ? `const source=defineSource({name:"count",shape:{n:"integer"},secrets:["key${String(n)}"],fetch:async()=>({n:0})});`
    : `const source=defineFeed({name:"feed",shape:{n:"integer"},keep:3,secrets:["key${field==="feed secrets"?String(n):"0"}"],connect:async()=>{void ${field==="feed connection"?String(n):"0"};}});`;
  const before=await authoredIdentity(declaration(1));const after=await authoredIdentity(declaration(2));
  expect(before).toBeDefined();expect(after).toBe(before);
});
it("follows an authored function with the same spelling as a core factory",async()=>{
  const declaration=(kind:string)=>`import {defineSource as factory} from "@liquideck/core";
    function defineSource(spec:{name:string;shape:{n:"integer"}}){return factory({...spec,shape:{n:"${kind}"},fetch:async()=>({n:0})});}
    const source=defineSource({name:"count",shape:{n:"integer"}});`;
  const before=await authoredIdentity(declaration("integer"),undefined,'import {reaction} from "@liquideck/core";');const after=await authoredIdentity(declaration("number"),undefined,'import {reaction} from "@liquideck/core";');
  expect(before).toBeDefined();expect(after).toBeDefined();expect(after).not.toBe(before);
});
