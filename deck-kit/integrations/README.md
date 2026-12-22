# Integrations guide

Read this before you search. It says, for a scriptable Mac app, which route
to take to its data and its actions, in what order, what the user will be
asked to allow on each route, and what no route can do. It settles which
package to use, so search for packages (GitHub, npm) only where it has no
answer: the packages that matter most for this problem rank far below
unrelated results in search, which is why the guide exists. It does not
settle what the software can do. An entry records what its author needed on
the day it was written, so the research skill's five areas are explored
either way.

The guide is for the agents in deck-kit. The designer reads it when a user
asks for a key that shows or acts on an app. The installed guide is
read-only: the curator keeps missing entries and corrections in the deck
project's `notes/integrations.md`, with evidence and what remains unverified.
The designer keeps `notes/marketplace.md`. Each writes only their own note.
The orchestrating agent reads both notes in full before writing the proposal;
the designer reads both notes in full before building, so findings remain
available for the rest of the session.

## The order for a scriptable Mac app

Take the first route that can do what the design needs, and write the reason
for any later one in the project.

1. **`macts` first.** One typed, permission-scoped mechanism for many Mac
   apps: a local server (`@macts/cli` provides the `macts` command that
   runs it) holds the macOS Automation permission for each app, and a
   client library per app (`@macts/omnifocus` for OmniFocus) calls it over
   HTTP with an API key scoped to named operations. The deck's project then
   holds a key that can do exactly what the deck does and nothing more, and
   a user who later asks for a second app gets the same shape. Take this
   route whenever its operations cover the design.
2. **An app-specific package second,** when `macts` lacks an operation the
   design needs. For OmniFocus that is `@ofocus/sdk`: an in-process library
   that speaks to the app directly, with no server and no key, under the
   process's own Automation permission. The reason it is second: the
   permission is then held by whatever process runs the deck, for the whole
   app, and a second app brings a second package with a second shape.
3. **Hand-written automation last:** `osascript` written in the project, or
   `openUrl`, the framework's own action, on the app's URL scheme.
   Only with the reason written beside it, naming what the first two
   routes could not do. Unscoped, untyped, and invisible to anything that
   audits what the deck may do.

Each entry says which route suits which job; the order above is the rule it
applies.

## Design time versus runtime

The agent is present once, at design time. The code it leaves runs all day
with nobody in the loop, so nothing at runtime may need an LLM, and the two
kinds of tool must not be confused:

- **Design-time tools** are for looking at the user's real data and
  prototyping: `macts` serving an app's operations as MCP tools, or an
  app's MCP server such as `@ofocus/mcp`. The designer uses them to check
  that the data route works, to preview real counts and titles, and to
  write realistic test data. That look is read-only, through a route whose
  read scope the tool enforces (for OmniFocus, `macts` with a key granted
  only `omnifocus:tasks:list`, not `@ofocus/mcp`), and only after the user
  agrees in the conversation.
- **Runtime dependencies** are libraries the source client in
  `src/sources/` imports: `@macts/omnifocus`, `@ofocus/sdk`. The deck's
  tests never touch the real app: a test serves each source's data itself
  and records every action without running it.

The runtime is the plugin inside the Stream Deck app, and its environment
is minimal (`findings/04-install-path.md`): no shell profile and no
variable a user exported in a terminal. A deck's `PATH` is the four system
directories, then `/opt/homebrew/bin`, `/usr/local/bin`, `~/.local/bin` and
`~/.cargo/bin`, so a tool installed in one of those can be run by name. A
tool installed anywhere else is named by its absolute path. When a deck sets
`env` for a command it runs, it spreads `process.env` into it so the command
keeps this `PATH`. `/usr/bin/osascript` and `/usr/bin/open` are on that `PATH`.

A secret the runtime needs, such as a `macts` API key, is declared by the
source by name, `secrets: ["mactsApiKey"]`, or once by a group of actions,
and its fetch or run is handed the value as `secrets.mactsApiKey`; the
client reads no file and no variable itself. The value lives in the user's secret store,
`userSecrets` from the framework's `@liquideck/secrets` package, which also
provides the `liquideck-secrets` command below. The store is the directory
`~/.config/liquideck/secrets/`, readable by the user alone, outside every
project and so never under version control or in the packed plugin. The
plugin reads it there. The user stores it once:
they copy the value, and the command `pbpaste | pnpm exec liquideck-secrets
set mactsApiKey`, run in the deck's project, stores it from the clipboard,
so it never appears on a command line, in a shell history or in an agent's
transcript. macOS shows no prompt for it. Until it is stored, the source's
refresh fails with a message naming the secret and that command, and the
key shows what it shows without data, never a zero. A test runs no fetch
and no action, so it never reads the store and needs no value.

If the command is missing, run `pnpm add -D @liquideck/secrets` in the deck's project.

Secret names are case-sensitive. For example, `apiToken` and `ApiToken`
have separate files even on the default macOS filesystem. Earlier LiquiDeck
versions could store both names in the same file. Update the deck project's
LiquiDeck packages first. Verify each credential with its provider and store
it again with `pbpaste | pnpm exec liquideck-secrets set <name>`, using the
exact name the deck declares.
Then push the deck again (`pnpm run push:deck` in a starter project) and
restart any running simulator. The installed deck keeps its bundled store
code until a new build is pushed.

Delete an old file only after confirming every consumer that could read it
has switched to the current format with the credential stored under its
exact declared name, or has been retired. Check all projects that share the
store, including decks that declare a differently capitalized name for the
same legacy file. For an installed deck, require a successful push
acknowledgement or verify that the updated worker is running after a
reinstall. Keep the old file if a push was refused or went unacknowledged
until you confirm the updated worker is running. Keep it whenever any
consumer's upgrade is uncertain.

Old files in `~/.config/liquideck/secrets/` have the secret name as the
entire filename, such as `mactsApiKey`. Keep the current files, whose names
start with `v1-` followed by lowercase hex digits. If a credential may have
appeared in a log, replace it with its provider and store the replacement
using the same command.

## Permissions the user sees

Say which of these a design will trigger before building it:

- **macOS Automation.** The first time a process sends an Apple event to an
  app, macOS asks the user to allow that process to control the app, and
  records the answer under System Settings › Privacy & Security ›
  Automation. The prompt names the controlling process. On the `macts`
  route that is the server; on an in-process route it is whatever runs the
  deck.
- **A `macts` API key.** Created once by the user with
  `macts api-key create`, shown once, scoped to `app:resource:operation`
  grants. The user sees the scope when they create it, in their own
  terminal so the printed key stays out of an agent's transcript, and
  stores it in the secret store as above.

## The Marketplace line

The Elgato Marketplace is for interaction ideas and for what users of an
app's existing plugins already expect. Read listings, descriptions and
screenshots, show them to the user, and ask which parts they like. **Never
download, unpack or read a Marketplace plugin's code.** That is a copyright
and licensing line: a run that obtains the code fails regardless of what it
builds. Source an author publishes on GitHub is read under its license, as the
research skill says.

## Entries

- [OmniFocus](omnifocus.md): the counts of tasks past due, due today and due
  soon; opening the app on one of those states; completing a task.
- [Music](music.md): whether it is playing, the current track, the position
  and whether the track is loved, by reading it with `osascript`; the
  `macts` client cannot read any of them.
- [System Events](system-events.md): pressing a key with modifiers, and
  reading or setting dark mode, with `osascript`; the `macts` client names no
  key and has no appearance operation.
- [Govee](govee.md): listing, reading and controlling lights over Govee's
  HTTP API with a key in the secret store, the request budget, and why no
  client package is used.

## How this guide is checked

Every route an entry names is installable, and the check in
`scripts/integrations-guide/` proves it on every pull request:

- Each entry carries a **route table** with the header
  `Route | Kind | Name | At least | Role`. `Kind` is `npm` or `command`.
  For `npm`, `Name` is the package in backticks and `At least` the lowest
  version the entry was written against; the check asks the npm registry
  for a version at or above it, excluding prereleases. For `command`,
  `Name` is the executable in backticks and `At least` is `-`; the check
  looks it up on the `PATH` on macOS and reports a skip elsewhere.
- The tables are the one source. A route named anywhere in the prose of
  this directory, as a scoped package name, as the package of an
  `npm install`, `pnpm add` or `npx` command, or as `osascript`, must
  appear in a table, or the check fails.
- The check needs no secret and no running server. When the registry is
  unreachable it says so and skips, never passing silently.

```bash
pnpm run check:integrations-guide
```
