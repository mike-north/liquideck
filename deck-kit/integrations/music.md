# Music

Music for Mac (bundle `com.apple.Music`). Written on 2026-11-11 against the
scripting dictionary that ships in the app (`/System/Applications/Music.app/Contents/Resources/com.apple.Music.sdef`,
read on macOS 27.3) and the `@macts/music` 0.2.0 typings. The AppleScript below
is checked against that dictionary; it was not run against a real Music,
so anything a real library or a real Mac could change is marked unverified.

## What this entry covers

1. **Whether Music is playing, paused or stopped.**
2. **The current track**: title and artist.
3. **The playback position** in seconds.
4. **Whether the current track is loved.** The current dictionary calls this
   property `favorited`; it has no property named `loved`.

## Route table

| Route        | Kind    | Name           | At least | Role                                                    |
| ------------ | ------- | -------------- | -------- | ------------------------------------------------------- |
| macts        | npm     | `@macts/music` | 0.2.0    | assessed, cannot read state, track, position or loved   |
| hand-written | command | `osascript`    | -        | the route that works: an AppleScript read in `/usr/bin` |

`@macts/music` is published under the MIT license, read on 2026-11-11 from the
registry (`npm view @macts/music license repository version`, version 0.2.0)
and naming `github.com/mike-north/macts` as its repository. `osascript` is `/usr/bin/osascript`, part of macOS, with no
license to record.

## The routes at a glance

| Route              | Reaches                                                            | The user sees                                                          | License evidence     | Cannot do                                                                                    |
| ------------------ | ------------------------------------------------------------------ | ---------------------------------------------------------------------- | -------------------- | -------------------------------------------------------------------------------------------- |
| `@macts/music`     | Music's transport commands through a local server and a scoped key | The key's scope when created; the Automation prompt, naming the server | MIT, registry, 0.2.0 | Read the player state, the current track, the position or loved (see below)                  |
| `osascript` (hand) | Everything the dictionary exposes, under the deck's own permission | One macOS Automation prompt for the process that runs the deck         | none (part of macOS) | Narrow the permission below "control Music"; push changes; read anything while Music is shut |

## Dictionary facts the script relies on

From the dictionary on 2026-11-11 (macOS 27.3):

- `player state` (read-only) is one of `stopped`, `playing`, `paused`,
  `fast forwarding`, `rewinding`.
- `player position` is the position in the current track, in seconds
  (`real`).
- `current track` (read-only) is a `track`, with `name`, `artist`,
  `duration` (seconds), and `favorited` (`boolean`, writable). There is no
  `loved` property in this dictionary.
- Music has no push: nothing tells the deck the track changed, so every
  value is polled at the source's cadence.

## Route 1: `@macts/music` (cannot cover this)

`@macts/music` 0.2.0 is an HTTP client to the `macts` server. Its
`MusicClient` exposes the app's commands (`play`, `pause`, `playpause`,
`nextTrack`, `previousTrack`, `stop`, ...) and typed records for tracks and
playlists (a track record has a `favorited` field), read in the published
`dist/index.d.ts` on 2026-11-11. It has **no getter for the current track,
the player state or the player position, and none for loved**: nothing on the
client reads what is playing now. A design that needs to _show_ what Music is
doing cannot take this route. A key that only _acts_ (play or pause, next,
previous) can, with the setup README describes for `macts`, which is more
setup than the one-line script below and a server to keep running.

## Route 2: `osascript`, for reading what Music is doing

The reason this route is taken, to be written beside the source: route 1
has no operation that reads state, track, position or loved.

**Never address Music while it is shut.** `tell application "Music"` launches
the app, so a poll every few seconds would reopen Music on a user who quit it.
Ask whether it is running first, which does not launch it:

```bash
/usr/bin/osascript \
  -e 'if application "Music" is not running then return "stopped"' \
  -e 'tell application "Music"' \
  -e '  set s to player state as text' \
  -e '  if s is "stopped" then return "stopped"' \
  -e '  set t to current track' \
  -e '  return s & linefeed & (name of t) & linefeed & (artist of t) & linefeed & (player position as text) & linefeed & (favorited of t as text)' \
  -e 'end tell'
```

Each `-e` is one line of the script. The project runs the same command as
`execFile("/usr/bin/osascript", ["-e", line, "-e", line, ...])` with the
absolute path, which does not depend on the deck's `PATH`, and splits `stdout` on newlines into state, title, artist,
position and loved.

What the script returns:

- Five lines when something is loaded: state (`playing`, `paused`,
  `fast forwarding`, `rewinding`), title, artist, position in seconds, and
  `true` or `false` for loved. One line, `stopped`, when Music is shut or
  stopped, because `current track` has no value then and asking for it is an
  error.
- Decode the position with `Number(...)`. Whether `player position as text`
  writes a decimal point on a Mac set to a region that uses a comma is
  unverified; guard with `Number.isFinite` and fail the refresh on a value
  that does not parse, so the key shows stale rather than a wrong position.
- A title or artist could contain a line break and shift the fields.
  Unverified against a real library; if it matters, have the script join the
  fields with a character a title cannot hold, such as a tab, and split on it.
- A track that is not in the library, such as a radio stream, may not answer
  `favorited` or `artist`. Unverified: try it at design time with the user's
  Music, and make the script return an empty line for a field the track does
  not answer rather than failing the whole read.

**Acting.** One command each; none needs a state read:

```bash
/usr/bin/osascript -e 'tell application "Music" to playpause'
/usr/bin/osascript -e 'tell application "Music" to next track'
/usr/bin/osascript -e 'tell application "Music" to set favorited of current track to true'
```

The last fails when nothing is loaded; the source's action decides what the
key shows then. Each of these launches Music if it is shut, which is right
for a press and wrong for a poll.

**Permissions the user sees.** One macOS Automation prompt, "allow ... to
control Music", naming the process that sends the Apple event: the process
that runs the deck. On a deck that is a Node process started by the Stream
Deck app, and the prompt is expected to name the Stream Deck app (not
verified on a deck). The answer is recorded under System Settings › Privacy
& Security › Automation. It is a whole-app grant: there is no scope narrower
than "control Music".

**When Music is shut or the permission is missing.** The first is the
one-line `stopped` result above. The second makes `osascript` exit non-zero
with an error that mentions not being authorized (-1743); let the refresh
fail with a message naming the Automation setting, so the key shows its last
value stale, never a zero or an invented "stopped".

## Not possible on any route

- Being told when the track or state changes. Every route polls.
- Reading anything while Music is not running.
- A permission narrower than the whole app.

## Which route suits which job

- **Showing state, title, artist, position or loved:** route 2, with the
  reason above.
- **Play, pause, next, previous only:** route 2's one-liners, or `macts` if
  the deck also uses it for another app and the user already runs the server.
  Route 1 does not remove the Automation grant; it moves it to the server.

Whichever is chosen, the source's test serves the script's five-line (or
one-line) answer itself; no test runs `osascript` or touches the user's
Music.
