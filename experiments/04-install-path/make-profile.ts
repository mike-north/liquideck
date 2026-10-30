/**
 * Builds the one bundled profile for the experiment-04 plugin as a `.streamDeckProfile` file.
 *
 * The layout mirrors the Stream Deck + profile shipped in Elgato's official "lights-out" sample
 * (https://github.com/elgatosf/streamdeck-plugin-samples/tree/main/lights-out): a zip whose root
 * is `<UUID>.sdProfile/` holding a profile manifest and one `Profiles/<id>/manifest.json` per page.
 * Two things in it are unverified for the Stream Deck + XL and are flagged in the findings note:
 * the `Device.Model` code, and how the `Profiles/<id>` folder names relate to the page UUIDs
 * (the sample's ids are reused verbatim because the relationship is not documented).
 *
 * Run from the experiment folder: `node make-profile.ts`. Needs `zip` on PATH (macOS ships it).
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const PLUGIN_DIR = "com.liquideck.exp04-install.sdPlugin";
const OUTPUT = join(PLUGIN_DIR, "profiles", "exp04-profile.streamDeckProfile");

/** Fresh id for this profile; the sample used an uppercase UUID here. */
const PROFILE_UUID = "3F2C5A10-8E41-4C7B-9B0D-04E7E5D2A1C4";

/**
 * Device model code. "20GBD9901" is the Stream Deck + (from the sample). The Stream Deck + XL's
 * code is unknown until a profile is exported from the app on the lab device; until then this is
 * a placeholder that is expected to be wrong, and the findings note says so.
 */
const DEVICE_MODEL = "20GBD9901";

/** Page ids copied from the sample's Stream Deck + profile (relationship to folder ids unverified). */
const PAGE_CURRENT = "37aea345-7227-420a-bff0-988d1b05aeaa";
const PAGE_DEFAULT = "75560e74-1759-4cf4-8cfb-91d738b906c4";
const FOLDER_WITH_ACTIONS = "6VNA6HBI4T10LFWGJ26HM1DEL8Z";
const FOLDER_EMPTY = "ELB0ST0NB56F937RI7BJHE86OGZ";

const keyState = {
	FontFamily: "",
	FontSize: 9,
	FontStyle: "",
	FontUnderline: false,
	OutlineThickness: 2,
	ShowTitle: true,
	TitleAlignment: "middle",
	TitleColor: "#ffffff",
};

/** One instance of our counter action, placed on key column/row 0,0. */
const counterAtTopLeft = {
	ActionID: "9d1f3b7e-2b6a-4c0f-9c6e-5f1f0a2b3c4d",
	LinkedTitle: true,
	Name: "Exp04 Counter",
	Settings: {},
	State: 0,
	States: [keyState],
	UUID: "com.liquideck.exp04-install.increment",
};

const root = join(PLUGIN_DIR, "profiles", `${PROFILE_UUID}.sdProfile`);
rmSync(root, { recursive: true, force: true });
mkdirSync(join(root, "Profiles", FOLDER_WITH_ACTIONS, "Images"), { recursive: true });
mkdirSync(join(root, "Profiles", FOLDER_EMPTY, "Images"), { recursive: true });

writeFileSync(
	join(root, "manifest.json"),
	JSON.stringify({
		Device: { Model: DEVICE_MODEL, UUID: "" },
		Name: "LiquiDeck Exp04",
		Pages: { Current: PAGE_CURRENT, Default: PAGE_DEFAULT, Pages: [PAGE_CURRENT] },
		Version: "2.0",
	}),
);
writeFileSync(
	join(root, "Profiles", FOLDER_WITH_ACTIONS, "manifest.json"),
	JSON.stringify({
		Controllers: [
			{ Actions: { "0,0": counterAtTopLeft }, Type: "Keypad" },
			{ Actions: {}, Type: "Encoder" },
		],
		Icon: "",
		Name: "",
	}),
);
writeFileSync(
	join(root, "Profiles", FOLDER_EMPTY, "manifest.json"),
	JSON.stringify({ Controllers: [{ Actions: {}, Type: "Keypad" }, { Actions: {}, Type: "Encoder" }], Icon: "", Name: "" }),
);

rmSync(OUTPUT, { force: true });
execFileSync("zip", ["-r", "-X", "-q", "exp04-profile.streamDeckProfile", `${PROFILE_UUID}.sdProfile`], {
	cwd: join(PLUGIN_DIR, "profiles"),
});
rmSync(root, { recursive: true, force: true });
console.log(`wrote ${OUTPUT}`);
