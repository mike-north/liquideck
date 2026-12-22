# OmniFocus

OmniFocus 4 for Mac (bundle `com.omnigroup.OmniFocus4`). Written against the
routes as published on 2026-11-01 and against the design in
`docs/legibility-phase.md`. Where a claim could not be checked without a
running OmniFocus or a plugged-in deck it says so.

## What this entry covers

1. **Three counts**: tasks past due, due today, due soon.
2. **Opening OmniFocus on one of those states**, from a hold on the key that
   shows it.
3. **Completing a task** by its id, for a cascade that shows one key per
   task.
4. **Opening a selected task** from that cascade.

## Route table

| Route        | Kind    | Name                      | At least | Role                                                |
| ------------ | ------- | ------------------------- | -------- | --------------------------------------------------- |
| macts        | npm     | `@macts/cli`              | 0.2.0    | design time: the `macts` command, server and keys   |
| macts        | npm     | `@macts/omnifocus-server` | 0.2.0    | design time: lets the server serve OmniFocus        |
| macts        | npm     | `@macts/omnifocus`        | 0.2.0    | runtime library: the OmniFocus HTTP client          |
| macts        | npm     | `@macts/sdk`              | 0.2.0    | runtime library: re-exports every app client        |
| ofocus       | npm     | `@ofocus/sdk`             | 0.8.0    | runtime library: in-process OmniJS client           |
| ofocus       | npm     | `ofocus`                  | 0.7.0    | design time: the `ofocus` command                   |
| ofocus       | npm     | `@ofocus/cli`             | 0.7.0    | design time: the same command as `ofocus-cli`       |
| ofocus       | npm     | `@ofocus/mcp`             | 0.5.3    | design time: MCP server over OmniFocus              |
| hand-written | command | `osascript`               | -        | last resort: AppleScript or OmniJS from the project |

Every package in the table is published under the MIT license, read on
2026-11-02 from the registry (`npm view <package> license`) and from the
`LICENSE` file of each repository, `github.com/mike-north/macts` and
`github.com/mike-north/ofocus`.

## Omni's own documentation

What OmniFocus can do is written here, and a package can only wrap it.
Each link was fetched on 2026-11-02 and resolved.

- Omni Automation, the OmniJS that `@ofocus/sdk` evaluates:
  <https://omni-automation.com/omnifocus/index.html>, written and
  maintained with The Omni Group; Omni's own site and manual have no
  automation page.
- The AppleScript dictionary, which the `macts` server drives: it ships in
  the app, opened from Script Editor's File › Open Dictionary, as Omni's
  manual says at
  <https://support.omnigroup.com/documentation/omnifocus/mac/2.7/en/scripting>
  (the OmniFocus 4 manual has no scripting chapter).
- The URL scheme route 3 uses: <https://inside.omnifocus.com/url-schemes>,
  The Omni Group's page.

## Route 1: `macts`

What exists today is an HTTP client to a local server. The server is a
Node process on the user's Mac that holds the Automation permission for
OmniFocus and runs the app's AppleScript dictionary on the client's behalf;
every call carries an API key and is checked against the key's grants.

**Setting it up** (the user, once, at design time):

The user handoff includes these commands in order: install the CLI before
the first `macts` command, then install the OmniFocus server before starting
the service or creating a key.

```bash
npm install -g @macts/cli
macts mcp install omnifocus          # installs @macts/omnifocus-server for the server to load
macts service install                # launchd agent, starts at login; or `macts --serve` for one session
macts api-key create --name liquideck --permission omnifocus:tasks:list
```

The key is printed once and cannot be shown again, so the user runs that
last command in their own terminal, copies the key, and stores it in the
secret store with `pbpaste | pnpm exec liquideck-secrets set mactsApiKey`
in the deck's project (see the README). The source declares
`secrets: ["mactsApiKey"]` and constructs the client with
`apiKey: secrets.mactsApiKey`. The port is 8372 unless the user chose
another: the client's default base URL is `http://localhost:8372`, and the
published 0.2.0 `macts --serve` and `macts service install` listen on 8372
when given no `--port` (read in the published code on 2026-11-03: the
client's `baseUrl` option is documented in its typings as defaulting to that
URL, and the server's own default is the constant `DEFAULT_PORT = 8372`; the launchd
agent passes `--port` only when `service install` was given one). The
CLI's README says `--port` defaults to 3000 and uses 3000 and 8080 in its
examples; that is wrong for 0.2.0, so do not pass `baseUrl` for it. Pass
`baseUrl` only when the user started the server with `--port`; the server's
`GET /health` endpoint confirms the port.

**The client** is `OmniFocusClient` from `@macts/omnifocus`, constructed
with `{ apiKey, baseUrl? }`; `@macts/sdk` re-exports the same class beside
every other app's client. Its resources are `tasks`, `inboxtasks`,
`projects`, `folders`, `tags` and `perspectives`, each with `list()`,
`get(id)` and `create(input)`, plus the app's own commands as methods:
`markComplete`, `markIncomplete`, `markDropped`, `synchronize`, `compact`,
`archive`.

**For the counts.** `tasks.list()` returns every task, each with `completed`,
`dropped`, `effectivelyCompleted`, `effectivelyDropped`, `dueDate` and
`effectiveDueDate`. Use `effectiveDueDate`: it includes a deadline inherited
from a project or parent task; `dueDate` is only the task's own deadline.
There is no filter and no count operation on this
route, so the source client fetches the whole list on every refresh and
counts in the project:

- past due: `effectiveDueDate` before now, not effectively completed or
  dropped;
- due today: `effectiveDueDate` within the current calendar day,
  `within(due, days(now))` with `days` and `within` from LiquiDeck's core;
- due soon: `effectiveDueDate` within a window the deck chooses, such as
  the three days after today, `within(due, days(now, 1, 3))`. OmniFocus
  has its own Due Soon setting (Settings › Dates & Times). The published
  `@macts/omnifocus` 0.2.0 typings have no operation that reads a setting
  or runs a script (read on 2026-11-04), so this route does not expose it
  as far as the typings show; the server package was not read, so whether
  the server can is unverified. Route 2 may reach it (below). Unless the
  user follows that setting, the window is written in the source client
  and said to the user.

Cost to state plainly: one request per refresh carrying every task in the
database, at the source's cadence (30 s unless the client says otherwise).
The key needs `omnifocus:tasks:list` and nothing else.

**For completing a task.** `markComplete(targets)` exists and needs the
grant `omnifocus:app:markComplete`. Its `targets` parameter is a string;
the form the server expects for a task id is not documented in the
published package and was not verified here. Treat completing through
`macts` as unverified until it is tried against a real OmniFocus at design
time; the `ofocus` route below is verified by its own documentation.

**For opening the app on a state: not possible on this route.** No
operation activates OmniFocus, opens a perspective or opens an item.
Opening on a state is route 3, with that reason.

**Permissions the user sees.** The scope of the key when they create it,
and macOS's Automation prompt for the server process the first time it
talks to OmniFocus (which name the prompt shows depends on how the server
was started, and was not verified here). The deck's own process is never
asked, because it only speaks HTTP to localhost.

**When the server is down** the client's request fails and the source's
refresh rejects. The deck then keeps the last counts, and a key reads them
with `stale` set (`view.data(source).stale`); it draws nothing of its own.
The key's `show` says what stale looks like, with the last counts still
shown, never a zero the source did not deliver. The
user is the one who starts the server; `macts service install` makes it
start at login, `macts service status` says whether it is running.

**Design time.** With `@macts/omnifocus-server` installed, `macts --mcp`
serves the same operations as MCP tools under a key, so the designer can
look at real tasks with a key that grants only `omnifocus:tasks:list`.
That is the one design-time route whose read-only scope is enforced by the
tool rather than promised by the agent.

## Route 2: `@ofocus/sdk`

An in-process library with no server and no key. Each call runs
`osascript` to evaluate an OmniJS script inside OmniFocus and parses the
JSON it returns. OmniFocus must be running; otherwise the call fails with
the error code `OMNIFOCUS_NOT_RUNNING`.

**For the counts.** `queryTasks(options)` takes due-date predicates
(`dueBefore`, `dueAfter`, `dueOn`, `dueWithin` such as `"2d"`; these are in
the published 0.8.0 typings, read on 2026-11-04, though its README shows
only a `dueBefore` example), a `status`
of `active`, `completed`, `dropped` or `deferred`, and `count: true`,
which returns only the number of matching tasks. Each count is one call
that moves one integer, and the filter runs inside OmniFocus. These
predicates do **not** count inherited deadlines correctly in 0.8.0:
`hasDue` and `dueBefore` (also `dueAfter`, `dueOn` and `dueWithin`) test
`t.dueDate`, not `t.effectiveDueDate`. A task with no own deadline but a
deadline inherited from its project is dropped before the deck sees it.
Reading an effective date later cannot recover a task the query discarded.

For effective dates on this route, request `effectiveDueDate` explicitly
in `fields`, together with the other fields the design reads, omit the
own-date predicates, and count from that field in the source. The default
projection includes `dueDate`, not `effectiveDueDate`. The 0.8.0 `OFTask`
type also omits `effectiveDueDate`, so check that the selected field is
present rather than silently treating an absent projection as no deadline.
Alternatively,
`evaluateScript` can read each task's `effectiveDueDate` inside OmniJS and
filter there. Route 1's `tasks.list()` already exposes `effectiveDueDate`;
use route 1 for a fixed window when it covers the design.

Lists default to **100 items**. For counting all matching tasks in the
source, use `all: true` or read every page; never count only the first page.
Reject an incomplete list (`hasMore: true`) rather than showing a partial
count. `count: true` counts all matches without that page cap, but retains
the same own-date predicate problem.

Established by code reading of the installed 0.8.0 package on 2026-11-04,
not by a query against a real OmniFocus: `dist/query/predicates.js` uses
the own date, `dist/query/fields.js` exposes the effective field, and
`dist/commands/tasks.js` with `dist/query/index.js` sets the page limit
and filters before projection. Effective-date behavior in a real app
remains unverified here.

**OmniFocus's own Due Soon setting.** Omni Automation's settings page
(<https://omni-automation.com/omnifocus/settings.html>, fetched on
2026-11-04) lists `DueSoonInterval` and `DueSoonGranularity` among
"the resulting keys in OmniFocus 4.3", and shows a script reading
`DueSoonGranularity` with `settings.integerForKey` (default 1). It states
no unit or meaning for either key and shows no example for
`DueSoonInterval`. So a script looks able to read the setting, and this
package's `evaluateScript` (inline OmniJS, result `unknown`) looks able to
run it. Not verified: that a script reads either key in OmniFocus 4, the
unit of each, and whether `Task.Status.DueSoon` (which OmniJS has, beside
`Task.Status.Overdue`) follows the setting; the page does not mention it.
A deck that follows the user's setting needs this route, and says that the
unit is unverified. Otherwise the deck chooses the window.

**For completing a task.** `completeTask(taskId)` returns the task's id,
name and `completed`.

**For opening the app.** `openItem(id)` looks up the item type and selects
a task, project, folder or tag URL. In 0.8.0 it looks for a project first
because a project and its backing task can share an ID. Use route 3 when
the deck needs to target the backing task itself. Route 3 also opens
perspectives such as Forecast. `focusOn(name)` narrows the window to a
project or folder.

**Permissions the user sees.** macOS's Automation prompt, naming the
process that runs the deck, the first time it talks to OmniFocus. On the
deck the plugin is a Node process started by the Stream Deck app, and the
prompt is expected to name the Stream Deck app. Not verified on a deck.
The grant is for the whole app: there is no scope narrower than
"control OmniFocus".

**What this route cannot do.** Nothing when OmniFocus is not running (the
`macts` server has the same dependency on the app, since it drives the
same dictionary); no push, so counts are polled at the source's cadence;
no scope narrower than the app.

**Design time.** `@ofocus/mcp` (`npx @ofocus/mcp`) serves OmniFocus to an
MCP client and lists write tools (`task_complete`, `task_delete`, …) beside
the read ones, with no read-only mode in its documentation. The `ofocus`
command (`npm install -g ofocus`, also `@ofocus/cli` as `ofocus-cli`) is
the same SDK at the shell, with the library's filters. Neither enforces a
read scope, so neither is the design-time look at real data the README
allows; that is route 1's scoped key.

## Route 3: explicit URLs for a perspective or task

Neither package opens OmniFocus on a perspective, so opening on a state
is `openUrl`, the framework's own action, on OmniFocus's URL
scheme, named in the source with this paragraph as its reason:

- `omnifocus:///forecast` opens Forecast, which shows past due and due
  today together, on the Mac.
- `omnifocus:///perspective/<name>` opens a custom perspective by name
  (spaces as `%20`); custom perspectives need OmniFocus Pro. Before
  proposing an opening action, ask whether the custom perspectives for
  each state already exist and what their exact names are. Having Pro
  does not mean those perspectives exist. Offer Forecast as the fallback
  if they do not; creating perspectives is separate setup the user must
  agree to, never an assumed prerequisite.
- `omnifocus:///past`, `omnifocus:///today` and `omnifocus:///soon` are
  documented for iOS only; do not rely on them on the Mac.
- `omnifocus:///task/<id>` targets one task. Use the ID from the selected
  task. The [example's source](../examples/src/sources/omnifocus.ts) accepts
  nonempty IDs made of ASCII letters, digits, dots, hyphens and underscores,
  following `@ofocus/sdk` 0.8.0's `validateId` (`dist/validation.js`).
  This includes repeating instances such as `ab7XE6LYJBv.0`. Exclude
  complete dot segments, which URL parsing would resolve. Each accepted
  ID passes unchanged as one path segment. An invalid ID starts a failed
  action logged as `openTask failed: …`, leaving the selection visible
  without requesting a launch.

`openUrl` hands the URL to `/usr/bin/open`, which goes through Launch
Services, not an Apple event, so no Automation prompt is expected for it;
that was not verified here. `openUrl` cannot observe whether the app opened
the intended item after macOS accepts the URL. Never promise an automatic
fallback for that failure; offer a separate gesture for a manual fallback.
Anything beyond opening a URL on this route is `osascript` from the project, which
is the whole-app Automation grant of route 2 without its types or its
error shape.

## Due dates, by route

A source hands a key a due date as a `Date`, or `undefined` for a task with
none (`"due?": "date"` in the shape). What each client returns, as its
published package says:

- **`@macts/omnifocus` 0.2.0 (checked 2026-11-04).** In the
  [published package](https://registry.npmjs.org/@macts/omnifocus/-/omnifocus-0.2.0.tgz),
  `dist/index.d.ts` declares `Task.effectiveDueDate: Date` but
  `TaskSchema.effectiveDueDate` as a string. The shipped source map's
  `src/client.ts`, `HttpClient.rpc`, returns the JSON response's `result`
  without parsing dates. The field therefore holds JSON: an ISO string
  when dated, not a `Date`; accept `null` or an absent field as no date.
  The absent-date form was not checked against a live app.
  Read it with `parseDate` from `@liquideck/core`:
  `const due = parseDate(task.effectiveDueDate);`
  Only `null` and absent fields return `undefined`. A valid `Date` is
  returned as is; an invalid `Date` throws. Strings must be ISO calendar
  dates (`YYYY-MM-DD`) or date-times (`YYYY-MM-DDTHH:mm`, optionally with
  seconds, fractional seconds, and `Z` or a `+HH:mm` / `-HH:mm` offset).
  Empty strings, legacy date-like prose and impossible dates throw
  `RangeError`; other types throw `TypeError`. A date-only string means
  local midnight of that calendar day, so it lands in the same day as
  `days()` even west of UTC. A date-time without an offset also means
  local time; an offset or `Z` fixes the instant.
  The `"due?": "date"` shape validates a `Date`; it does not parse strings.
  An invalid date in a date field of the shape makes the key show stale.
  Call `parseDate` before counting or filtering, where a bad date could
  otherwise silently disappear instead of failing the refresh.
  No design-time look at real tasks is needed for this.
- **`@ofocus/sdk` 0.8.0.** The default `OFTask.dueDate` is the task's
  own date, `string | null`. For inherited deadlines use the explicitly
  selected `effectiveDueDate` described in route 2, then
  `due: parseDate(task.effectiveDueDate)`. Its field projection serializes
  a present date with `toISOString()` and otherwise returns `null` (code
  reading, not a real-app check). An unreadable string fails the refresh,
  so the key shows stale rather than a wrong date.

## Not possible on any route

- Opening Forecast filtered to one state on the Mac. Forecast shows past
  due and today together; one state per key needs a custom perspective.
- Being told when a task changes. Every route polls.
- Anything while OmniFocus is not running.

## Which route suits which job

- **Counts for a fixed window:** take route 1 with a key scoped to
  `omnifocus:tasks:list`, and count `effectiveDueDate` in the source client.
  Recommend route 2 only for a needed operation route 1 does not expose,
  such as the setting-following design above, and name that operation.
  The lack of an existing server is setup to explain, not a missing
  operation or a reason to recommend the whole-app grant.
- **Opening on a state:** route 3's URL scheme, with the reason above.
- **Opening one task:** route 1 has no task-opening operation. Use route 3's
  `omnifocus:///task/<id>` so the task remains the target even when its ID
  is shared with a project that route 2 would choose.
- **Completing a task,** when a cascade is built: route 2's `completeTask`,
  or route 1's `markComplete` once its target form has been verified at
  design time.

Whichever is chosen, the source client's test drives its counting on data
the test writes; no test touches the user's OmniFocus.
