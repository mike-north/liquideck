/** A connection with no events cannot replace a predecessor's event-derived point. */
import {expect,it} from "vitest";
import {STREAM_DECK_PLUS_XL,action,defineActions,defineDeck,defineFeed,mountDeck,page,reaction,state,type Connection,type View,type World} from "../../src/index.js";
import {MONDAY,flush,recordingWorld} from "./helpers.js";
const T0=MONDAY.getTime();
/** Keep delivery ports so the test controls the first event independently of connection. */
const feedWorld=()=>{const r=recordingWorld();const conns:Connection[]=[];const world:World={...r.world,connect:(_source,connection)=>{conns.push(connection);return new Promise(()=>undefined);}};return {...r,world,conns};};
/** Restrict effects to the reaction's entries. */
const marks=(...worlds:ReturnType<typeof recordingWorld>[])=>worlds.flatMap(w=>w.runs.filter(({request})=>request.action==="mark").map(({request})=>request.payload));
it("waits for an event before evaluating an empty-feed fallback on replacement", async () => {
  let now = T0;
  const presence = defineFeed({ name: "presence", keep: 1, shape: { where: "string" }, connect: () => Promise.resolve() });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => view.data(presence).value?.at(-1)?.where ?? "unknown";
  const deck = (label: string) => defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "presence", read, enter: item => mark(`${label}:${item}`) })] });
  const a = feedWorld(); const old = mountDeck(deck("old"), {  at: MONDAY, world: a.world, now: () => now, log: () => undefined }); await flush();
  now = T0 + 1_000; a.conns[0]?.emit({ where: "home" }); await flush();
  now = T0 + 5_000; const b = feedWorld(); const logs: string[] = [];
  const candidate = mountDeck(deck("new"), {  at: new Date(now), committed: false, world: b.world, now: () => now, log: line => { logs.push(line); } }); await flush();
  now = T0 + 6_000; candidate.handover.commit(old.handover.retire()); await flush();
  expect(marks(b)).toEqual([]);
  now = T0 + 20_000; b.conns[0]?.emit({ where: "home" }); await flush();
  const performed = marks(a, b);
  expect(performed.filter(item => String(item).startsWith("new:"))).toEqual([]);
  expect(logs).toEqual(["the reaction presence: waiting on push: presence has not caught up"]);
  old.stop(); candidate.stop();
});

it("retains the inherited item while the new connection has no events", async () => {
  let now = T0;
  const presence = defineFeed({ name: "presence", keep: 1, shape: { where: "string" }, connect: () => Promise.resolve() });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => view.data(presence).value?.at(-1)?.where;
  const deck = (label: string) => defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "presence", read, enter: item => mark(`${label}:${item}`) })] });
  const a = feedWorld(); const old = mountDeck(deck("old"), {  at: MONDAY, world: a.world, now: () => now, log: () => undefined }); await flush();
  now = T0 + 1_000; a.conns[0]?.emit({ where: "home" }); await flush();
  now = T0 + 5_000; const b = feedWorld(); const logs: string[] = [];
  const candidate = mountDeck(deck("new"), {  at: new Date(now), committed: false, world: b.world, now: () => now, log: line => { logs.push(line); } }); await flush();
  now = T0 + 6_000; candidate.handover.commit(old.handover.retire()); await flush();
  expect(marks(b)).toEqual([]);
  now = T0 + 20_000; b.conns[0]?.emit({ where: "home" }); await flush();
  const performed = marks(a, b);
  expect(performed).toEqual(["old:home"]);
  expect(logs).toEqual(["the reaction presence: waiting on push: presence has not caught up"]);
  old.stop(); candidate.stop();
});

it("continues a UI-derived reading when both connections are empty",async()=>{
  let now=T0;const feed=defineFeed({name:"emptyPair",keep:1,shape:{n:"integer"},connect:()=>Promise.resolve()});
  const mode=state({initial:0,on:{next:(n:number)=>n+1}});
  const {mark}=defineActions({mark:action<number>(()=>undefined)});
  const read=(view:View)=>{view.data(feed);return view.state(mode);};
  const definition=defineDeck({device:STREAM_DECK_PLUS_XL,pages:[page("home",[])],reactions:[reaction({name:"empty pair",read,enter:mark})]});
  const aw=feedWorld();const a=mountDeck(definition,{ at:MONDAY,world:aw.world,now:()=>now});await flush();
  now+=5_000;const bw=feedWorld();const b=mountDeck(definition,{ at:new Date(now),committed:false,world:bw.world,now:()=>now});await flush();
  now+=1_000;b.handover.commit(a.handover.retire());now+=1_000;b.perform(mode.next());await flush();
  expect(marks(bw)).toEqual([1]);a.stop();b.stop();
});
