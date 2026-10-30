/**
 * Smoke test for generate-profile.ts against the assumed-structure fixture.
 * Asserts every slot/builtin position in DEFAULT_LAYOUT lands at the intended key, and that
 * nothing else is present. Run: node test-generate.ts
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { DEFAULT_LAYOUT, SLOT_ACTION_UUID, findManifests, generate } from "./generate-profile.ts";

const dir = mkdtempSync(join(tmpdir(), "exp05-"));
const out = join(dir, "test.streamDeckProfile");
generate({ template: "fixtures/assumed-template", out, name: "Test", layout: DEFAULT_LAYOUT, keepIds: false });
execFileSync("/usr/bin/unzip", ["-q", out, "-d", join(dir, "x")]);
const files = findManifests(join(dir, "x"));
const top = JSON.parse(readFileSync(files[0]!, "utf8"));
assert.equal(top.Name, "Test");
assert.notEqual(top.Pages.Current, "11111111-2222-3333-4444-555555555555", "page id should be regenerated");
assert.ok(files[1]!.includes(top.Pages.Current), "page folder renamed to match manifest");
const page = JSON.parse(readFileSync(files[1]!, "utf8"));
const keys = page.Controllers.find((c: { Type: string }) => c.Type === "Keypad").Actions;
const dials = page.Controllers.find((c: { Type: string }) => c.Type === "Encoder").Actions;
for (const [c, r] of DEFAULT_LAYOUT.slotKeys) assert.equal(keys[`${c},${r}`]?.UUID, SLOT_ACTION_UUID, `slot at ${c},${r}`);
for (const [c, r] of DEFAULT_LAYOUT.builtin.keys) assert.equal(keys[`${c},${r}`]?.UUID, DEFAULT_LAYOUT.builtin.uuid, `builtin at ${c},${r}`);
assert.equal(Object.keys(keys).length, DEFAULT_LAYOUT.slotKeys.length + DEFAULT_LAYOUT.builtin.keys.length);
for (const d of DEFAULT_LAYOUT.slotDials) assert.equal(dials[`${d},0`]?.UUID, SLOT_ACTION_UUID, `dial ${d}`);
assert.equal(Object.keys(dials).length, DEFAULT_LAYOUT.slotDials.length);
const ids = [...Object.values(keys), ...Object.values(dials)].map((a: any) => a.ActionID);
assert.equal(new Set(ids).size, ids.length, "every placement has a distinct ActionID");
assert.ok(ids.every((id) => !/^AAAAAAAA/.test(id)), "template ActionIDs were regenerated");
assert.ok(/\.sdProfile\/manifest\.json$/.test(files[0]!), "top-level manifest sits in a .sdProfile folder");
assert.equal(top.Version, "2.0");
assert.equal(top.Device.Model, "20GBX9901");
rmSync(dir, { recursive: true, force: true });
console.log("ok");
