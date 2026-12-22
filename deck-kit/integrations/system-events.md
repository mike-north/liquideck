# System Events

System Events, the background application that ships with macOS (bundle
`com.apple.systemevents`) and scripts the keyboard, the user interface of
other applications and some system settings. Written on 2026-11-11 against
the scripting dictionary that ships in the app
(`/System/Library/CoreServices/System Events.app/Contents/Resources/SystemEvents.sdef`,
read on macOS 27.3) and the `@macts/system-events` 0.2.0 typings. The
AppleScript below is checked against that dictionary; it was not run against
a real System Events, so what a real Mac could change is marked unverified.

## What this entry covers

1. **A key press with modifiers**, such as ⇧⌘5 or ⌃⌘Q, sent to whatever
   application has the keyboard focus.
2. **Reading whether dark mode is on.**
3. **Setting dark mode** on, off, or to the opposite of what it is.

## Route table

| Route        | Kind    | Name                   | At least | Role                                                         |
| ------------ | ------- | ---------------------- | -------- | ------------------------------------------------------------ |
| macts        | npm     | `@macts/system-events` | 0.2.0    | assessed, cannot name a key and cannot read or set dark mode |
| hand-written | command | `osascript`            | -        | the route that works: AppleScript run from `/usr/bin`        |

`@macts/system-events` is published under the MIT license, read on 2026-11-11
from the registry (`npm view @macts/system-events license repository version`,
version 0.2.0) and naming `github.com/mike-north/macts` as its repository.
`osascript` is `/usr/bin/osascript`, part of macOS, with no license to record.

## The routes at a glance

| Route                  | Reaches                                                         | The user sees                                                                                        | License evidence     | Cannot do                                                                                   |
| ---------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------- |
| `@macts/system-events` | System Events' commands through a local server and a scoped key | The key's scope when created; the Automation prompt, naming the server                               | MIT, registry, 0.2.0 | Name the key to press; read or set the appearance (see below)                               |
| `osascript` (hand)     | Key presses and the appearance, under the deck's own permission | An Automation prompt for System Events, and expected for a key press an Accessibility prompt (below) | none (part of macOS) | Narrow the permission below "control System Events"; reach a key the target app is blocking |

## Dictionary facts the scripts rely on

From the dictionary on 2026-11-11 (macOS 27.3):

- `keystroke` takes the characters to type as its direct parameter and an
  optional `using` of one or a list of `command down`, `control down`,
  `option down`, `shift down`.
- `key code` takes a key code (an integer) with the same `using`, for keys
  that are not characters: arrows, return, escape, function keys.
- The appearance is a property of the `appearance preferences` object:
  `dark mode`, a `boolean` ("use dark menu bar and dock"), readable and
  writable.

## Route 1: `@macts/system-events` (cannot cover this)

`@macts/system-events` 0.2.0 is an HTTP client to the `macts` server, read in
the published `dist/index.d.ts` on 2026-11-11. Its `SystemEventsClient` has
`keystroke(using?: string)` and `keyCode(using?: string)`: the only
parameter either takes is the modifiers. **Neither takes the key itself**, so
a client call cannot say which key to press. The package types `Appearances`
(`'blue' | 'graphite'`, the old accent setting), and has **no operation that
reads or sets dark mode**. A design that needs either takes route 2.

## Route 2: `osascript`

The reason this route is taken, to be written beside the source: route 1 has
no operation that names a key and none that reads or sets the appearance.

Run each script from the project as `execFile("/usr/bin/osascript", ["-e",
script])` with the absolute path, which does not depend on the deck's `PATH`. The commands below show the same call at
a shell.

**A key press with modifiers.**

```bash
/usr/bin/osascript -e 'tell application "System Events" to keystroke "5" using {shift down, command down}'
/usr/bin/osascript -e 'tell application "System Events" to keystroke "q" using {control down, command down}'
```

The press goes to the application that has the keyboard focus when it runs.
Which application that is when a Stream Deck key is pressed is unverified;
a design that depends on it says so to the user. For a key that is not a
character, use `key code` with the integer for that key:

```bash
/usr/bin/osascript -e 'tell application "System Events" to key code 123 using {command down}'
```

Two things the press does not do. It does not check that the target
application accepted it; the source's action has nothing to read back. And a
shortcut reserved by the system or by the target application may not arrive.
Neither was run here.

**Reading dark mode.**

```bash
/usr/bin/osascript -e 'tell application "System Events" to tell appearance preferences to return dark mode'
```

Prints `true` or `false`. Decode with `stdout.trim() === "true"` and reject
any other output so the refresh fails and the key shows stale, never `false`
by default.

**Setting dark mode.**

```bash
/usr/bin/osascript -e 'tell application "System Events" to tell appearance preferences to set dark mode to true'
/usr/bin/osascript -e 'tell application "System Events" to tell appearance preferences to set dark mode to not dark mode'
```

The second is a toggle in one call. It changes the whole Mac's appearance
at once.

**Permissions the user sees.**

- **macOS Automation**, "allow ... to control System Events", naming the
  process that sends the Apple event: the process that runs the deck. On a
  deck that is a Node process started by the Stream Deck app, and the prompt
  is expected to name the Stream Deck app (not verified on a deck). Recorded
  under System Settings › Privacy & Security › Automation. A whole-app grant:
  nothing narrower than "control System Events".
- **Accessibility, for key presses.** macOS is expected to allow
  synthetic key events only from a process the user has listed under
  System Settings › Privacy & Security › Accessibility; without that
  `osascript` fails with an error saying it is not allowed to send
  keystrokes (1002). Not in the dictionary, and not verified on this Mac, so
  say it to the user as expected and as unverified. Dark mode needs only the
  Automation grant, expected, also unverified.

**When the permission is missing.** `osascript` exits non-zero with an error
that mentions not being authorized (-1743 for Automation, 1002 for
Accessibility). Let the refresh or the action fail with a message naming the
setting, so the key keeps its last value stale or shows that the press did
not land, never a result the script did not produce.

## Not possible on any route

- Knowing whether the target application did anything with a key press.
- Being told when dark mode changes elsewhere. Every route polls.
- A permission narrower than the whole app.

## Which route suits which job

- **A key press with modifiers:** route 2, with the reason above.
- **Reading or setting dark mode:** route 2, with the reason above.

Whichever is chosen, the action's test records the script it would run and
the source's test serves `true` or `false` itself; no test runs `osascript`
or sends a key.
