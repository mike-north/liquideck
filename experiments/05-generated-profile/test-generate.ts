/**
 * Smoke test for generate-profile.ts against the REAL exported template (`template/unzipped`,
 * exported from Stream Deck 7.6.0 for the + XL). Asserts every slot/builtin position in
 * DEFAULT_LAYOUT lands at the intended key, nothing else is present, and the profile/page ids
 * were regenerated consistently in both folder names and manifests. Run: node test-generate.ts
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { DEFAULT_LAYOUT, SLOT_ACTION_UUID, findManifests, generate } from "./generate-profile.ts";

const dir = mkdtempSync(join(tmpdir(), "exp05-"));
const out = join(dir, "test.streamDeckProfile");
const TEMPLATE_PROFILE_ID = "bc772605-c130-4867-8bce-f01fb2c994c2";
const TEMPLATE_PAGE_ID = "849f52ac-6af3-4a54-9db4-cc3536c9c789";
generate({ template: "template/unzipped", out, name: "Test", layout: DEFAULT_LAYOUT, keepIds: false });
execFileSync("/usr/bin/unzip", ["-q", out, "-d", join(dir, "x")]);
const files = findManifests(join(dir, "x"));
const top = JSON.parse(readFileSync(files[0]!, "utf8"));
assert.equal(top.Name, "Test");
const pageId: string = top.Pages.Pages[0];
assert.notEqual(pageId, TEMPLATE_PAGE_ID, "page id should be regenerated");
assert.notEqual(top.Pages.Default, "ab7f0b31-ae3c-4422-b66e-e19187a4133c", "default page id should be regenerated");
assert.ok(!files[0]!.toLowerCase().includes(TEMPLATE_PROFILE_ID), "profile folder renamed");
assert.ok(files[0]!.includes(`Profiles/${pageId.toUpperCase()}`) === false, "profile folder is not the page id");
const pageFile = files.find((f) => f.includes(`/${pageId.toUpperCase()}/`));
assert.ok(pageFile, "page folder renamed (upper-case) to match the lower-case manifest id");
const page = JSON.parse(readFileSync(pageFile!, "utf8"));
const keys = page.Controllers.find((c: { Type: string }) => c.Type === "Keypad").Actions;
const dials = page.Controllers.find((c: { Type: string }) => c.Type === "Encoder").Actions;
for (const [c, r] of DEFAULT_LAYOUT.slotKeys) assert.equal(keys[`${c},${r}`]?.UUID, SLOT_ACTION_UUID, `slot at ${c},${r}`);
for (const [c, r] of DEFAULT_LAYOUT.builtin.keys) assert.equal(keys[`${c},${r}`]?.UUID, DEFAULT_LAYOUT.builtin.uuid, `builtin at ${c},${r}`);
assert.equal(Object.keys(keys).length, DEFAULT_LAYOUT.slotKeys.length + DEFAULT_LAYOUT.builtin.keys.length);
for (const d of DEFAULT_LAYOUT.slotDials) assert.equal(dials[`${d},0`]?.UUID, SLOT_ACTION_UUID, `dial ${d}`);
assert.equal(Object.keys(dials).length, DEFAULT_LAYOUT.slotDials.length);
const ids = [...Object.values(keys), ...Object.values(dials)].map((a: any) => a.ActionID);
assert.equal(new Set(ids).size, ids.length, "every placement has a distinct ActionID");
assert.ok(ids.every((id) => !["2e6d65d1-a02f-4156-b71c-e2091c8ddc66", "49d776dd-06cb-405c-93e6-ada89d73cd19", "039c4cc6-7d7c-46ae-b846-860fcfcb80bc"].includes(id)), "template ActionIDs were regenerated");
assert.ok(ids.every((id) => id === id.toLowerCase()), "ActionIDs are lower-case like the export");
assert.ok(/Profiles\/[0-9A-F-]{36}\.sdProfile\/manifest\.json$/.test(files[0]!), "profile manifest sits in Profiles/<UUID>.sdProfile");
assert.equal(top.Version, "3.0");
assert.equal(JSON.parse(readFileSync(join(dir, "x", "package.json"), "utf8")).DeviceModel, "20GBX9901");
assert.equal(top.Device.Model, "20GBX9901");
rmSync(dir, { recursive: true, force: true });
console.log("ok");
