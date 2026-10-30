# Findings — 04 Install path

**Hypothesis:** An agent can install a packaged plugin by running `open` on the `.streamDeckPlugin` file, needing at most one confirmation click, and can reach the running plugin through a deep link.

**Verdict:** _pending — hardware not yet held. Everything below is preparation; claims marked "from docs, to verify" or "from inspection, to verify" have not been observed on the device._

## What we did
Preparation only (no deck state touched):
- Scaffolded a throwaway plugin `com.liquideck.exp04-install` under `experiments/04-install-path/` from the Elgato CLI 1.10.4 template (`@elgato/streamdeck` 3.0.4, SDKVersion 3, Node 24 runtime). It handles `streamDeck.system.onDidReceiveDeepLink` and appends each link to `runtime-logs/deeplinks.jsonl`; on startup it writes `process.execPath`, `argv`, `execArgv`, `cwd`, and the environment (PATH and other safe variables verbatim, everything else redacted to its name) to `runtime-logs/env-<timestamp>.json`.
- Bundled one profile (`profiles/exp04-profile.streamDeckProfile`, built by `make-profile.ts`) declared in the manifest `Profiles` entry with `DeviceType: 13` (Stream Deck + XL), `AutoInstall: true`.
- `streamdeck validate` passes; `streamdeck pack` produced `experiments/04-install-path/dist/com.liquideck.exp04-install.streamDeckPlugin` (13 files, 277 kB unpacked). Not installed, not linked.
- Researched the deep-link format, bundled-profile behaviour, the `.streamDeckProfile` file format, the Marketplace install flow, and the macOS handler registrations.

Hardware phase (to run when the token arrives), in ratchet order:
1. Baseline: note the current profile on the + XL; screenshot the Stream Deck app. `open dist/com.liquideck.exp04-install.streamDeckPlugin`; count and screenshot every prompt; note whether the bundled profile is offered and in what words; note whether the deck switches profile.
2. Confirm the plugin is running (`streamdeck list` / its log) and that `runtime-logs/env-*.json` appeared; record PATH and execPath.
3. `open "streamdeck://plugins/message/com.liquideck.exp04-install/hello?name=exp04#frag"`; confirm the record in `runtime-logs/deeplinks.jsonl` and its parsed fields. Also try the passive form (`?streamdeck=hidden`) and note whether the app comes to the front.
4. Export a profile from the app for the + XL to learn its `Device.Model` code; if the bundled profile was rejected because of the placeholder model code, fix it, re-pack, and reinstall once to re-test the profile offer.
5. Marketplace (verify, do not explore): the scheme route is deprecated per the 6.4 changelog; do not click "Get" (it adds the product to Mike's Marketplace library, an account change). Document the scheme from inspection only.
6. Clean up: remove the bundled profile and the plugin via the Stream Deck app, restore the original profile, verify `streamdeck list` no longer shows the plugin, confirm on camera.

## What we learned
Preparation-stage facts (confidence noted; "seen" means observed locally, "docs" means read in Elgato's docs):
- **Deep links** (docs, to verify): format `streamdeck://plugins/message/<plugin-uuid>[/path][?query][#fragment]`; the SDK exposes `streamDeck.system.onDidReceiveDeepLink` and `ev.url` carries `href`, `path`, `query`, `fragment` (seen in the 3.0.4 typings, compiles). Active links need Stream Deck 6.5+, passive (`streamdeck=hidden` in the query) 7.0+. Keep under 2,000 characters; local only. Source: https://docs.elgato.com/streamdeck/sdk/guides/deep-linking
- **Bundled profiles** (docs, to verify): manifest `Profiles[]` entries have `Name` (path without `.streamDeckProfile`), `DeviceType`, `Readonly`, `DontAutoSwitchWhenInstalled`, `AutoInstall` (6.6+, default true). "By default, users are prompted to install bundled Stream Deck profiles when the plugin is first installed." `DeviceType` 13 = Stream Deck + XL (seen in the CLI's bundled manifest schema, accepted by `streamdeck validate`). Sources: https://docs.elgato.com/streamdeck/sdk/guides/profiles, https://docs.elgato.com/streamdeck/sdk/references/manifest
- **`.streamDeckProfile` format** (seen, from Elgato's official lights-out sample, undocumented): a zip with one root folder `<UUID>.sdProfile/` holding `manifest.json` (`Device.Model`, `Device.UUID`, `Name`, `Pages{Current,Default,Pages[]}`, `Version: "2.0"`) and `Profiles/<26-char id>/manifest.json` per page with `Controllers[{Type: Keypad|Encoder|Neo, Actions{"col,row": …}}]`. Sample model codes: Stream Deck 20GAA9901, Mini 20GAI9901, XL 20GAT9901, + 20GBD9901, Neo 20GBJ9901. The + XL code is unknown; the bundled profile currently carries the + code as a placeholder (expected wrong, step 4 fixes it). The page-folder ids are not base-36 of the page UUIDs; the relationship is unknown, so the sample's ids were reused. Source: https://github.com/elgatosf/streamdeck-plugin-samples/tree/main/lights-out
- **Opening a `.streamDeckPlugin`** (docs: not found; seen: Launch Services registers `/Applications/Elgato Stream Deck.app` as handler for `.streamdeckplugin`, `.streamdeckprofile`, and the `streamdeck:` URL scheme). What the app shows on open is undocumented; to verify. No command-line install exists in the CLI (commands: create, link, unlink, list, restart, stop, dev, validate, pack, config). Source: https://docs.elgato.com/streamdeck/cli
- **Install URL scheme is deprecated** (docs, via the lab manager's desk research): the Stream Deck 6.4 changelog deprecates installing plugins through a `streamdeck://` scheme, so any scheme found in step 5 may work today and vanish later; the plan treats it as fragile and documentary only. Source: https://docs.elgato.com/streamdeck/sdk/references/changelog
- **Marketplace install button** (from inspection of marketplace.elgato.com's JavaScript, to verify; nothing clicked): the "Get" button calls an authenticated Marketplace API for per-product download links returning `deep_link` and `direct_link`, then does `window.location.replace(deep_link)` inside an "Opening <name> in Stream Deck" modal. The Stream Deck app's deep-link host is `streamdeck`. The link's path is generated server-side for a logged-in owner of the product, so it is not observable without clicking Get (which adds the product to the account's library). Step 5 therefore stays documentary.
- **Runtime** (docs, to verify): Stream Deck 7.6 bundles Node 20.20.2 / 24.22.1 / 26.12.1 selected by `Nodejs.Version`; plugins are launched with `--enable-source-maps --no-global-search-paths`; PATH and the inherited environment are not documented. Plugin logs go to `<plugin>.sdPlugin/logs/`; app logs to `~/Library/Logs/ElgatoStreamDeck/`. Source: https://docs.elgato.com/streamdeck/sdk/introduction/plugin-environment
- **Agent-driven scaffolding** (seen): `streamdeck create` is an interactive wizard with no non-interactive flags; an agent has to render the CLI's template itself (done here).

## Evidence
- `experiments/04-install-path/dist/com.liquideck.exp04-install.streamDeckPlugin` — the packaged plugin.
- `experiments/04-install-path/runtime-logs/` — will hold `env-*.json` and `deeplinks.jsonl` once installed.
- Screenshots of install prompts: pending.

## Surprises
- Before reading `LAB.md`, the orchestrator's toolchain check listed the top-level folders of `~/Library/Application Support/com.elgato.StreamDeck` and ran `defaults read com.elgato.StreamDeck`. Nothing was read beyond that and nothing from it is used here; recorded for honesty.
- Both `pnpm` and `npm` refuse to run anywhere under this repo's worktrees: the nodenv `pnpm` shim is corepack, which walks up to the main checkout's `package.json` and rejects `devEngines.packageManager.version: "^11.12.0"` (a range). `COREPACK_ENABLE_PROJECT_SPEC=0 pnpm …` works; noted in the shared notes folder.
- The `.streamDeckProfile` format is undocumented; Elgato's own sample plugin is the only public source found.

## Open questions
- Does opening the file show zero, one, or more prompts, and is the bundled profile offered at the same time?
- Does the plugin process inherit a login-shell PATH, a launchd PATH, or something else?
- What is the Stream Deck + XL's `Device.Model` code, and does the app accept a hand-built profile at all?
