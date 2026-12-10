/** Clone validation protects commitment from malformed transfer records. */
import { expect, it } from "vitest";
import { defineDeck, STREAM_DECK_PLUS_XL, page, reaction, mountDeck, type ReactionHistory } from "../../src/index.js";
import { decodeHistory, decodeKeptReceipt, historyOf, type ReactionSnapshot } from "../../src/reaction-history.js";
import { MONDAY, recordingWorld } from "./helpers.js";

/** Every row begins from a recognized encoding so it reaches its intended guard. */
const snapshot: ReactionSnapshot = {
  reactions:[{name:"boundary",reading:"read"}],
  readings:[{name:"boundary",reading:"read",item:"active",at:1,sources:[{name:"source",at:1,digest:"0".repeat(64)}],kept:[]}],
  reports:[{name:"source",at:1,digest:"0".repeat(64)}],kept:[],
};

/** Both transfers describe held and saved revisions. Only a receipt uses the digest as storage evidence. */
const keptReport = { name: "count", held: { lineage: ["first"], revision: 1 }, saved: undefined, saving: true };

it.each([{ name: 1 }, { held: { lineage: [], revision: 1 } }, { saved: { lineage: ["first"], revision: -1 } }, { saving: 1 }])(
  "rejects a malformed kept report in either transfer (%j)", invalid => {
    const kept = [{ ...keptReport, ...invalid }];
    expect(decodeHistory({ version: 1, opaque: { ...snapshot, kept } })).toBeUndefined();
    expect(decodeKeptReceipt({ version: 1, kept })).toBeUndefined();
  },
);

it("interprets a kept report's digest only in a storage receipt", () => {
  for (const digest of [undefined, "0".repeat(64), "wrong"]) {
    const kept = [{ ...keptReport, digest }];
    expect(decodeHistory({ version: 1, opaque: { ...snapshot, kept } })?.kept).toEqual(kept);
    expect(decodeKeptReceipt({ version: 1, kept })).toEqual(digest === "wrong" ? undefined : kept);
  }
});

/** A missing digest is allowed on reading dependencies and storage receipts only. */
it.each([
  { digest: undefined, required: false, optional: true, requiredReads: 1, optionalReads: 1 },
  { digest: 42, required: false, optional: false, requiredReads: 1, optionalReads: 2 },
  { digest: "a".repeat(64), required: true, optional: true, requiredReads: 2, optionalReads: 3 },
  { digest: "A".repeat(64), required: false, optional: false, requiredReads: 2, optionalReads: 3 },
])("checks the report fields in order for digest $digest", ({ digest, required, optional, requiredReads, optionalReads }) => {
  // Each transfer reads only the fields relevant to that kind of report.
  const reads: string[] = [];
  const observed = new Proxy({ ...keptReport, at: 1, digest }, {
    get(target, key, receiver): unknown {
      reads.push(String(key));
      return Reflect.get(target, key, receiver);
    },
  });

  const report = decodeHistory({ version: 1, opaque: { ...snapshot, reports: [observed] } });
  expect(reads.splice(0)).toEqual(["name", "at", ...Array<string>(requiredReads).fill("digest")]);
  expect(report !== undefined).toBe(required);

  const readings = [{ ...snapshot.readings[0], sources: [observed] }];
  const reading = decodeHistory({ version: 1, opaque: { ...snapshot, readings } });
  expect(reads.splice(0)).toEqual(["name", "at", "at", ...Array<string>(optionalReads).fill("digest")]);
  expect(reading !== undefined).toBe(optional);

  const receipt = decodeKeptReceipt({ version: 1, kept: [observed] });
  expect(reads).toEqual(["name", "held", "saved", "saving", ...Array<string>(optionalReads).fill("digest")]);
  expect(receipt !== undefined).toBe(optional);
});

it.each(["reports","digest","report time","point time","source time","reading digest","version"] as const)("rejects an isolated invalid %s member", kind => {
  const valid=historyOf(snapshot);
  expect(decodeHistory(structuredClone(valid))).toBeDefined();
  const body = kind==="reports" ? {...snapshot,reports:undefined}
    : kind==="digest" ? {...snapshot,reports:[{...snapshot.reports[0],digest:"wrong"}]}
    : kind==="report time" ? {...snapshot,reports:[{...snapshot.reports[0],at:Number.NaN}]}
    : kind==="point time" ? {...snapshot,readings:[{...snapshot.readings[0],at:Number.POSITIVE_INFINITY}]}
    : kind==="source time" ? {...snapshot,readings:[{...snapshot.readings[0],sources:[{name:"source",at:Number.NaN}]}]}
    : kind==="reading digest" ? {...snapshot,readings:[{...snapshot.readings[0],sources:[{name:"source",at:1,digest:"invalid"}]}]}
    : snapshot;
  const invalid={version:kind==="version" ? 2 : 1,opaque:body};
  expect(decodeHistory(invalid)).toBeUndefined();
  const logs:string[]=[];
  const deck=mountDeck(defineDeck({device:STREAM_DECK_PLUS_XL,pages:[page("home",[])],reactions:[reaction({name:"boundary",read:()=>"active",enter:[]})]}),{ at:MONDAY,committed:false,world:recordingWorld().world,log:line=>{logs.push(line);}});
  expect(()=>{deck.handover.commit(invalid as unknown as ReactionHistory);}).not.toThrow();
  expect(logs).toEqual(["Reaction history was not recognised; successor reactions are starting fresh.","the reaction boundary: starting fresh on push: the predecessor failed"]);
  deck.stop();
});
it.each(["failed","timeout","Timeout",undefined,3])("validates a separate unavailable cause: %j", cause => {
  const logs:string[]=[];
  const deck=mountDeck(defineDeck({device:STREAM_DECK_PLUS_XL,pages:[page("home",[])],reactions:[reaction({name:"boundary",read:()=>1,enter:[]})]}),{ at:MONDAY,committed:false,world:recordingWorld().world,log:line=>{logs.push(line);}});
  deck.handover.commitWithoutHistory(cause as "failed"|"timeout");
  const valid=cause==="failed"||cause==="timeout";
  expect(logs).toEqual([
    ...(valid?[]:["Unavailable reaction history cause was not recognised; treating it as failed."]),
    `the reaction boundary: starting fresh on push: ${cause==="timeout" ? "the predecessor did not reply within its grace" : "the predecessor failed"}`,
  ]);
  deck.stop();
});

it.each(["committed","retired","stopped"] as const)("ignores unavailable-history calls after %s", terminal=>{
  const logs:string[]=[];
  const deck=mountDeck(defineDeck({device:STREAM_DECK_PLUS_XL,pages:[page("home",[])],reactions:[reaction({name:"terminal",read:()=>1,enter:[]})]}),{ at:MONDAY,committed:false,world:recordingWorld().world,log:line=>{logs.push(line);}});
  if(terminal==="committed")deck.handover.commit();else if(terminal==="retired")deck.handover.retire();else deck.stop();
  deck.handover.commitWithoutHistory("bad" as "failed");expect(logs).toEqual([]);deck.stop();
});
