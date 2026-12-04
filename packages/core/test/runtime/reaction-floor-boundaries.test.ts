/** Source-floor boundaries use report evidence, not connection readiness. */
import {expect,it,vi} from "vitest";
import * as digest from "../../src/report-digest.js";
import {snapshotOf} from "../../src/reaction-history.js";
import {STREAM_DECK_PLUS_XL,action,defineActions,defineDeck,defineFeed,defineSource,mountDeck,page,reaction,state,type Connection,type View,type World} from "../../src/index.js";
import {MONDAY,flush,recordingWorld} from "./helpers.js";
const T0=MONDAY.getTime();
/** Separate connection readiness from event emission. */
const feedWorld=()=>{const r=recordingWorld();const conns:Connection[]=[];const world:World={...r.world,connect:(_source,c)=>{conns.push(c);return new Promise(()=>undefined);}};return {...r,world,conns};};
/** Observe entry actions without counting ordinary input actions. */
const marks=(...worlds:ReturnType<typeof recordingWorld>[])=>worlds.flatMap(w=>w.runs.filter(({request})=>request.action==="mark").map(({request})=>request.payload));
it("allows a nonmatching later feed event to meet a report floor", async () => {
  let now = T0;
  const presence = defineFeed({ name: "presence", keep: 3, shape: { where: "string" }, connect: () => Promise.resolve() });
  const wake = state({ initial: 0, on: { pulse: (n: number) => n + 1 } });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => { view.state(wake); return view.data(presence).value?.at(-1)?.where; };
  const definition = (label: string) => defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "presence", read, enter: (item: string) => mark(`${label}:${item}`) })] });
  const a = feedWorld(); const old = mountDeck(definition("old"), {  at: MONDAY, world: a.world, now: () => now }); await flush();
  now = T0 + 5_000; const b = feedWorld(); const logs: string[] = [];
  const candidate = mountDeck(definition("new"), {  at: new Date(now), committed: false, world: b.world, now: () => now, log: line => { logs.push(line); } }); await flush();
  now = T0 + 30_000; a.conns[0]?.emit({ where: "home" }); await flush();
  now = T0 + 32_000; candidate.handover.commit(old.handover.retire()); await flush();
  now = T0 + 40_000; b.conns[0]?.emit({ where: "car" }); await flush();
  expect(marks(a, b)).toEqual(["old:home", "new:car"]);
  expect(logs).toEqual(["the reaction presence: waiting on push: presence has not caught up","the reaction presence: on push: presence met the report time but may still lag in events", "the reaction presence: on push: UI state or page may have restarted"]);
  old.stop(); candidate.stop();
});

it("accepts a report at the exact time boundary with different data", async () => {
  let now = T0;
  const wake = state({ initial: 0, on: { pulse: (n: number) => n + 1 } });
  const cal = defineSource({ name: "cal", shape: { busy: "boolean" }, cadenceMs: 30_000, fetch: () => Promise.resolve({ busy: false }) });
  const { mark } = defineActions({ mark: action<string>(() => undefined) });
  const read = (view: View) => { view.state(wake); const v = view.data(cal).value; return v === undefined ? undefined : v.busy ? "busy" : "free"; };
  const definition = (label: string) => defineDeck({ device: STREAM_DECK_PLUS_XL, pages: [page("home", [])], reactions: [reaction({ name: "cal", read, enter: (item: string) => mark(`${label}:${item}`) })] });
  const aw = recordingWorld(); const a = mountDeck(definition("old"), {  at: MONDAY, world: aw.world, now: () => now }); aw.answer(cal, { busy: false }); await flush();
  now = T0 + 5_000; const bw = recordingWorld();
  const b = mountDeck(definition("new"), {  at: new Date(now), committed: false, world: bw.world, now: () => now, log: () => undefined }); bw.answer(cal, { busy: false }); await flush();
  now = T0 + 30_000; a.advanceTo(new Date(now)); aw.answer(cal, { busy: true }); await flush();
  b.advanceTo(new Date(T0 + 35_000)); bw.answer(cal, { busy: false }); await flush();
  now = T0 + 31_000; b.handover.commit(a.handover.retire()); await flush();
  now = T0 + 32_000; b.perform(wake.pulse()); await flush();
  expect(marks(aw, bw)).toEqual(["old:busy", "new:free"]);
  a.stop(); b.stop();
});


it("serializes the reported value identity in a retired reading",async()=>{
  const source=defineSource({name:"carriedDigest",shape:{n:"integer"},fetch:()=>Promise.resolve({n:1})});
  const world=recordingWorld();const deck=mountDeck(defineDeck({device:STREAM_DECK_PLUS_XL,pages:[page("home",[])],reactions:[reaction({name:"carried",read:view=>view.data(source).value?.n,enter:[]})]}),{ at:MONDAY,world:world.world});
  world.answer(source,{n:1});await flush();
  expect(snapshotOf(deck.handover.retire()).readings[0]?.sources).toEqual([{name:source.name,at:T0,digest:digest.reportDigest({n:1})}]);
  deck.stop();
});
it("memoises a retained window across multiple reaction floors",async()=>{
  let now=T0;
  const source=defineFeed({name:"memoEvents",keep:3,shape:{where:"string"},connect:()=>Promise.resolve()});
  const read=(view:View)=>view.data(source).value?.at(-1)?.where;
  const definition=defineDeck({device:STREAM_DECK_PLUS_XL,pages:[page("home",[])],reactions:[reaction({name:"first",read,enter:[]}),reaction({name:"second",read,enter:[]})]});
  const aw=feedWorld();const a=mountDeck(definition,{ at:MONDAY,world:aw.world,now:()=>now});await flush();
  now=T0+500;const bw=feedWorld();const b=mountDeck(definition,{ at:new Date(now),committed:false,world:bw.world,now:()=>now,log:()=>undefined});await flush();
  now=T0+1_000;aw.conns[0]?.emit({where:"home"});bw.conns[0]?.emit({where:"home"});await flush();
  now=T0+2_000;aw.conns[0]?.emit({where:"car"});bw.conns[0]?.emit({where:"car"});await flush();
  now=T0+10_000;aw.conns[0]?.emit({where:"home"});await flush();
  const history=a.handover.retire();const hashed=vi.spyOn(digest,"reportDigest");
  try {now+=1;b.handover.commit(history);expect(hashed).toHaveBeenCalledTimes(2);}
  finally {hashed.mockRestore();a.stop();b.stop();}
});
it.each([1,2,3])("limit: timestamps can admit an intermediate backlogged event (capacity %i)",async keep=>{
  let now=T0;
  const source=defineFeed({name:"backlog",keep,shape:{where:"string"},connect:()=>Promise.resolve()});
  const {mark}=defineActions({mark:action<string>(()=>undefined)});
  const read=(view:View)=>view.data(source).value?.at(-1)?.where;
  const definition=(who:string)=>defineDeck({device:STREAM_DECK_PLUS_XL,pages:[page("home",[])],reactions:[reaction({name:"backlog",read,enter:item=>mark(`${who}:${item}`)})]});
  const aw=feedWorld();const a=mountDeck(definition("old"),{ at:MONDAY,world:aw.world,now:()=>now});await flush();
  const bw=feedWorld();const logs:string[]=[];const b=mountDeck(definition("new"),{ at:MONDAY,committed:false,world:bw.world,now:()=>now,log:line=>{logs.push(line);}});await flush();
  now=T0+1_000;aw.conns[0]?.emit({where:"home"});await flush();
  now=T0+1_100;bw.conns[0]?.emit({where:"home"});await flush();
  now=T0+2_000;aw.conns[0]?.emit({where:"car"});await flush();
  now=T0+3_000;aw.conns[0]?.emit({where:"office"});await flush();
  now=T0+12_000;b.handover.commit(a.handover.retire());await flush();
  now=T0+13_000;bw.conns[0]?.emit({where:"car"});await flush();
  now=T0+14_000;bw.conns[0]?.emit({where:"office"});await flush();
  expect(marks(bw)).toEqual(["new:car","new:office"]);
  expect(logs).toEqual(["the reaction backlog: waiting on push: backlog has not caught up","the reaction backlog: on push: backlog met the report time but may still lag in events"]);
  a.stop();b.stop();
});
