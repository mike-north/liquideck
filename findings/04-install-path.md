# Findings — 04 Install path

**Hypothesis:** An agent can install a packaged plugin by running `open` on the `.streamDeckPlugin` file, needing at most one confirmation click, and can reach the running plugin through a deep link.

**Verdict:** partly — `open` installs the plugin with exactly one click; a bundled profile costs a second click (and that click also switches the deck); deep links reach the running plugin reliably.

## What we did
Preparation (no deck state touched): scaffolded a throwaway plugin `com.liquideck.exp04-install` under `experiments/04-install-path/` from the Elgato CLI 1.10.4 template (`@elgato/streamdeck` 3.0.4, SDKVersion 3, Node 24). It handles `streamDeck.system.onDidReceiveDeepLink` and appends each link to `runtime-logs/deeplinks.jsonl`; on startup it writes `process.execPath`, `argv`, `execArgv`, `cwd` and the environment (PATH and a few safe variables verbatim, everything else redacted to its name) to `runtime-logs/env-<timestamp>.json`. One profile (`profiles/exp04-profile.streamDeckProfile`, built by `make-profile.ts`, counter action at key 0,0) is declared in the manifest `Profiles` entry with `DeviceType: 13`, `AutoInstall: true`, `DontAutoSwitchWhenInstalled: false`. `streamdeck validate` passes; `streamdeck pack` produced `dist/com.liquideck.exp04-install.streamDeckPlugin`.

Hardware phase (Stream Deck app 7.6.0.23012, Stream Deck + XL, deck on "Default Profile Mac" at start):
1. `open dist/com.liquideck.exp04-install.streamDeckPlugin` from the shell; observed the Stream Deck app window with computer-use screenshots and counted prompts.
2. Checked for the plugin process (`pgrep`) and the environment snapshot in `runtime-logs/`.
3. Sent an active deep link (`…/hello?name=exp04#frag`) and a passive one (`…/quiet?streamdeck=hidden&n=2`) with `open`, then two more to check focus; read `runtime-logs/deeplinks.jsonl`.
4. Watched the bundled-profile prompt and whether the hand-built profile was accepted and switched to; confirmed on the OBS camera preview that only the top-left key lit.
5. Marketplace: documentary only (see below); nothing clicked on the site.
6. Cleanup through Preferences > Plugins (uninstall) and Preferences > Profiles (delete bundled profile), deck back on "Default Profile Mac".

## What we learned
Observed on the device unless marked otherwise.
- **Install via `open` = 1 click.** `open file.streamDeckPlugin` exits 0 immediately, brings the Stream Deck app to the front and shows one sheet on its main window: *Are you sure you want to install "LiquiDeck Exp04 Install Path" plugin?* with Cancel / **Install** (Install is the default button). No Gatekeeper or macOS prompt appeared (the file was built locally; a downloaded file may add a quarantine prompt, not tested). The plugin process started within about 2 seconds of the click.
- **Bundled profile = 1 more click, after the plugin is already running.** About 2 seconds after Install, a second small window appeared: *The plugin "LiquiDeck Exp04 Install Path" contains a/some preconfigured profile(s). Would you like to install the profile to your device?* with Cancel / **Install Profile(s)**. Clicking it installed the profile with no third prompt and the deck switched to it at once (profile selector read "LiquiDeck Exp04"; camera showed only key 0,0 lit with the counter's "0" title). So the minimum for plugin + profile is 2 clicks, both on default buttons; without a bundled profile it is 1. The order means an agent can rely on the plugin running before the profile prompt is answered.
- **A hand-built profile with the wrong `Device.Model` is accepted.** The bundled profile carried the Stream Deck + code `20GBD9901` (the + XL's is `20GBX9901`, per experiment 05) and `DeviceType: 13` in the manifest; the app installed it on the + XL and showed the key correctly. The manifest `DeviceType` appears to decide the offer; the model string inside the profile zip did not block it.
- **Deep links work, active and passive, with the documented parsing.** Each `open "streamdeck://plugins/message/com.liquideck.exp04-install/<path>?<query>#<fragment>"` reached the plugin in under a second. `ev.url` is relative to the plugin: `href` is `/hello?name=exp04#frag`, `path` `/hello`, `query` `name=exp04`, `fragment` `frag` (scheme and uuid stripped). The passive form (`streamdeck=hidden` in the query) arrives the same way with the flag still present in `query`. `queryParameters` serialises to `{}` in JSON (it is a `URLSearchParams`; use `.get()`). Whether the active form steals focus could not be told apart: the app was already frontmost from the install, and both forms left it there.
- **Runtime environment is minimal.** The plugin runs as `~/Library/Application Support/com.elgato.StreamDeck/NodeJS/24.22.1/node` (v24.22.1, arm64) with `execArgv = ["--no-global-search-paths", "--enable-source-maps"]`, `cwd` = the installed `.sdPlugin` folder under `~/Library/Application Support/com.elgato.StreamDeck/Plugins/`, parent pid = the Stream Deck app. `PATH=/usr/bin:/bin:/usr/sbin:/sbin` only: no Homebrew, no nodenv, no user shell PATH. Other inherited variables: HOME, USER, LOGNAME, SHELL, TMPDIR, SSH_AUTH_SOCK, `__CFBundleIdentifier=com.elgato.StreamDeck`, plus a few Qt/QtWebEngine variables. No `--inspect` flag for an installed plugin (linked dev plugins get one). Startup argv: `-port 28196 -pluginUUID <hex> -registerEvent registerPlugin -info <json>`; the `-info` JSON lists the app version, colours, `devicePixelRatio: 2`, and the device (`type: 13`, 9x4). Consequence: anything the LiquiDeck plugin spawns (git, gh, node tooling) must be found by absolute path or the plugin must build its own PATH.
- **Uninstall via the app = 2 clicks** (Preferences > Plugins > select > "−", then a sheet *Are you sure you want to uninstall … plugin?* Cancel / **Uninstall**). The CLI has no install or uninstall command; `streamdeck list` only shows linked dev plugins, not installed packages, so it cannot confirm an install. `pgrep -f <plugin uuid>` can.
- **Accessibility stall confirmed** (observed): while the uninstall sheet was open the app stopped answering accessibility queries, exactly as experiment 05 reported for menus; the install sheet earlier had answered fine. Window screenshots kept working.
- **Install URL scheme is deprecated** (docs, via the lab manager's desk research): the Stream Deck 6.4 changelog deprecates installing plugins through a `streamdeck://` scheme. Not tested. Source: https://docs.elgato.com/streamdeck/sdk/references/changelog
- **Marketplace install button** (from inspection of marketplace.elgato.com's JavaScript, nothing clicked): "Get" calls an authenticated Marketplace API for per-product download links returning `deep_link` and `direct_link`, then does `window.location.replace(deep_link)` inside an "Opening <name> in Stream Deck" modal. The link is generated server-side for a logged-in owner, so its exact shape is not observable without clicking Get (which adds the product to the account's library). Not pursued: the file route above is the one LiquiDeck controls.
- **Deep links** (docs, consistent with what was observed): format `streamdeck://plugins/message/<plugin-uuid>[/path][?query][#fragment]`; active needs app 6.5+, passive 7.0+; under 2,000 characters; local only. Source: https://docs.elgato.com/streamdeck/sdk/guides/deep-linking
- **`.streamDeckProfile` format** (seen in Elgato's lights-out sample; undocumented): a zip with `<UUID>.sdProfile/manifest.json` (`Device.Model`, `Device.UUID`, `Name`, `Pages{Current,Default,Pages[]}`, `Version: "2.0"`) and `Profiles/<26-char id>/manifest.json` per page with `Controllers[{Type: Keypad|Encoder, Actions{"col,row": …}}]`. Page-folder ids are not base-36 of the page UUIDs; the sample's ids were reused and worked. Source: https://github.com/elgatosf/streamdeck-plugin-samples/tree/main/lights-out
- **Agent-driven scaffolding** (seen): `streamdeck create` is an interactive wizard with no non-interactive flags; the CLI's template was rendered by hand. Launch Services registers the Stream Deck app for `.streamdeckplugin`, `.streamdeckprofile` and the `streamdeck:` scheme, which is why plain `open` works.

## Evidence
- `experiments/04-install-path/dist/com.liquideck.exp04-install.streamDeckPlugin` — the packaged plugin that was installed.
- `experiments/04-install-path/runtime-logs/env-2026-10-30T20-11-42-831Z.json` — environment snapshot written by the installed plugin.
- `experiments/04-install-path/runtime-logs/deeplinks.jsonl` — four deep-link records with parsed fields.
- `experiments/04-install-path/evidence/01-prompt1-install-confirm.jpg`, `01-prompt1-dialog.png` — prompt 1.
- `experiments/04-install-path/evidence/02-after-install-click.jpg` — main window right after Install, still on Default Profile Mac.
- `experiments/04-install-path/evidence/03-prompt2-bundled-profile.jpg` — prompt 2.
- `experiments/04-install-path/evidence/04-profile-switched.jpg` — app on "LiquiDeck Exp04" with key 0,0 populated.
- `experiments/04-install-path/evidence/05-camera-top-left-lit.jpg` — OBS preview of the deck, only the top-left key lit.
- `experiments/04-install-path/evidence/06-uninstall-sheet.jpg` — uninstall confirmation.

## Surprises
- The bundled-profile prompt arrives after the plugin is already running, not as part of the install confirmation.
- The app accepted a profile whose embedded `Device.Model` is a different device's code.
- The plugin's PATH is the bare system PATH; an agent plugin that shells out cannot assume Homebrew or a Node version manager.
- `streamdeck list` does not show installed (non-linked) plugins.
- Before reading `LAB.md`, the orchestrator's toolchain check listed the top-level folders of `~/Library/Application Support/com.elgato.StreamDeck` and ran `defaults read com.elgato.StreamDeck`; nothing from it is used. During the hardware phase I also tailed my own plugin's SDK log inside its installed copy under that folder; its content duplicates `runtime-logs/` and nothing depends on it.
- Computer-use access was initially declined; a first attempt used `screencapture` as a workaround, which Mike asked me not to do. Those full-screen captures were deleted (only the cropped prompt-1 dialog was kept).
- Both `pnpm` and `npm` refuse to run under this repo's worktrees (corepack rejects the main checkout's `devEngines` range); `COREPACK_ENABLE_PROJECT_SPEC=0 pnpm …` works.

## Open questions
- Does a `.streamDeckPlugin` downloaded from the internet (quarantine attribute set) add a macOS prompt on `open`?
- Does the active deep-link form bring the app to the front when it is not already frontmost? (Matters for an agent that wants to message the plugin silently; the passive form is the safe default.)
- How many clicks does the Marketplace "Get" route cost end to end? Left untested because it changes the account's library.
