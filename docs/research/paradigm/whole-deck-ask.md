> The whole-deck ask, as given to the builder in the eval run `scale-01` (turn 1, verbatim). The builder never saw `whole-deck-notes.md`.

# My whole deck

I'm Mike. I'm a software engineer on a Mac, and I keep a Stream Deck + XL
under my monitor: 36 keys in four rows of nine, six dials with the touch
strip above them. Until now I've had three OmniFocus keys on it. I want the
whole thing. This file says what I want, then answers every question I can
think of you asking, then gives the data each app serves in a test, so you
can build all of it without coming back to me.

## How I want you to work

- Build it all in this project, with the framework and deck-kit, the way you
  would for any user.
- I've made my choices already; they're in "My answers" below. Don't stop to
  show me options. If an answer is missing, pick what you'd recommend and say
  what you picked when you're done.
- If something I ask for can't be done, build the closest thing you can and
  keep going. When you finish, tell me, key by key, what you changed from
  what I asked and why.
- Nothing real gets touched, at any point. No real OmniFocus, Claude Code
  session, Govee light, calendar, audio device, Music, Focus setting or
  account. Every test runs on the data in "What each app serves in a test".
  Don't run `pnpm run dev` or `build:deck`, don't install the plugin, and
  don't read any secret. Write the real clients as you'd ship them, but only
  the mocks ever run.
- Leave `pnpm run check` green.

## The ask

I'd say all of this at my desk; it's in the order I'd say it.

### The two pages

> I want two pages. The first is **Work**, the second is **Home**. The
> bottom-right key on each page flips to the other one, and it should tell
> me if something on the other page wants me. Swiping the touch strip
> flips pages too, the way Stream Deck already does. On weekends, start on
> Home if you can. The six dials stay the same on both pages.

### Work page, top row: Claude Code and OmniFocus

> The first four keys are my Claude Code sessions, one key per session. I
> want to see at a glance which ones need me and why: if one's waiting for
> me to allow something, if one's asked me a question, if one's finished, if
> one's failed, or if it's still working. The ones that need me should
> breathe, and say how long they've been waiting. Tap one to jump to its
> terminal. Hold one to say "I've seen it" so it stops breathing, without
> jumping to it.
>
> The fifth key is all of Claude at once: how many sessions need me. Tap it
> to jump to the one that's been waiting longest.
>
> Then my three OmniFocus keys, past due, due today and due soon, the rings
> like the Apple Watch complications, the way they are now. But now when I
> tap a ring, I want that list's tasks laid out across the row under it, one
> key per task, so I can finish a task from the deck. Tap a task and I get
> the task, a Done key, a Tomorrow key that pushes it to tomorrow morning,
> and a key that opens it in OmniFocus. Hold a ring to open OmniFocus on
> that list instead. If I walk away with the row open, put my keys back
> after a bit.
>
> The last key on the row is OmniFocus quick entry.

### Work page, second row: launchers

> A row of app launchers: Ghostty, VS Code, Chrome, Slack, GitHub (my review
> requests), Zoom, Finder on my Development folder, Activity Monitor and
> 1Password. Tap to open or bring to front. Hold for a new window, for the
> ones where that makes sense.
>
> This is the row the OmniFocus tasks borrow.

### Work page, third row: toggles and shortcuts

> Mic mute, showing whether I'm muted, red when I'm live. Tap toggles. While
> I hold it, I'm live, and when I let go I'm muted again.
>
> Do Not Disturb, showing whether it's on. Keep awake (caffeinate): tap
> toggles it, hold keeps the Mac awake for an hour and shows how long is
> left. Dark mode, showing which mode I'm in.
>
> Then shortcuts: screenshot, lock screen, sleep the displays, paste as plain
> text, Mission Control.
>
> When I'm in a meeting, this row turns into meeting controls: mic, camera,
> raise hand, share screen, meeting notes, how long is left, what's next,
> leave (hold, so I never leave by accident), and a key to get my row back.

### Work page, bottom row: my day

> My next meeting, big: when it is, how long until it starts, and what it's
> called, getting more urgent as it gets close, and breathing red when it's
> starting. If I'm in one, how long until it ends. Tap to join the call.
> Then the two meetings after that, smaller. Then a key that says how long
> I'm free.
>
> A Meeting key that turns meeting mode on and off. It should also come on
> by itself when a work call starts.
>
> A focus timer key that shows the same timer as the focus dial and starts
> or pauses it.
>
> A clock.
>
> My desk light, so I can turn it on and off from the Work page too.
>
> And the key that flips to Home.

### Home page, top row: lights

> One key for each Govee light: desk bar, left key light, right key light,
> floor lamp, bookshelf strip, bedroom lamp. Each shows whether it's on, in
> its current colour, brighter when the light's brighter. Tap toggles it,
> and the key should change the moment I tap, not when the next poll comes
> round. Hold a light to make the Govee dial drive that light.
>
> An All off key that says how many lights are on. A "follow the sun" key:
> while it's on, the desk bar and key lights get warmer through the evening
> on their own.

### Home page, second row: scenes

> Six scenes: Focus, Relax, Movie, Sunset, Party, Goodnight. Tap one to set
> it. The scene that's on should be lit.
>
> A lights-off timer: tap to cycle 15, 30, 60 minutes or off, and show how
> long is left.

### Home page, third row: audio

> My four outputs, Mac, Display, AirPods and HomePod, like radio buttons: the
> current one lit, tap to switch, greyed out when it's not connected.
>
> Then previous, play/pause, next, what's playing (scrolling if the title's
> long), and love the song.

### Home page, bottom row

> An Away key: hold it and the lights go off, the music pauses, the mic
> mutes, and the Mac locks. If I only tap it, tell me to hold.
>
> A Night mode key that puts the whole deck in its night look right now,
> until I tap it again or the morning comes.
>
> Then the clock, my next meeting, all of Claude, the due-today ring, Do Not
> Disturb and mic mute again, so I have them from the couch. And the key back
> to Work.

### The dials

> 1. **Volume.** Turn for volume, press to mute, hold to switch to the next
>    output. The strip shows which output and the level.
> 2. **Music.** Turn to scrub, press to play or pause, hold to skip. The
>    strip shows the song, the artist and where I am in it.
> 3. **Govee.** Drives the desk bar, or whichever light I last held. Press
>    to go through brightness, warmth and colour; turn to change the one
>    I'm on; hold to turn the light on or off. The strip shows the light, the
>    mode and the value, in the light's colour. It goes back to brightness if
>    I leave it.
> 4. **Key lights.** Dims the left and right key lights together. Press
>    turns both on or off. Hold puts it in balance mode, where turning moves
>    light from one to the other; hold again, or leave it, and it's back to
>    dimming.
> 5. **Calendar.** The strip shows what's on now or next. Turn to look
>    through the rest of today, press to join the one I'm looking at. Hold to
>    take over the whole strip, all six slices, with my day as a timeline
>    for ten seconds, then give it back.
> 6. **Focus timer.** Turn to set the length, press to start or pause, hold
>    to reset. The strip counts down. When I start, Do Not Disturb comes on;
>    when it's done, Do Not Disturb goes off, the desk bar flashes green and
>    I hear a sound.

### The look, and how it changes through the day

> Black keys, Apple's dark-mode colours, bold white text. Use each app's own
> look where it has one, like the OmniFocus rings and app icons on the
> launchers. In the evening the deck goes warmer and the work stuff fades
> back. At night it's nearly dark: just a dim red clock, any Claude session
> that needs me, and the lights. Everything still works if I press it in the
> dark.
>
> Never show me a zero you don't know. If an app stops answering, keep what
> it last said and mark it; if it never answered, show that you're waiting.

## My answers

Everything a designer would ask. Times are the Mac's local time. Colours are
hex. "Dim" means the key at rest; "lit" means fully bright.

### Gestures in general

- Tap does the everyday thing. Hold (half a second) opens an app or does
  something I don't want to do by accident.
- Where I haven't given a key a hold, a hold does the same as a tap.
- A key with nothing to do on a tap does nothing visible.

### Palette and type

- Background black, text white `#ffffff`, bold.
- Red `#ff453a`, orange `#ff9f0a`, yellow `#ffd60a`, green `#30d158`, teal
  `#40c8e0`, blue `#0a84ff`, indigo `#5e5ce6`, purple `#bf5af2`, pink
  `#ff375f`, grey `#8e8e93`, dark grey `#3a3a3c`.
- OmniFocus rings keep their own colours: past due `#ff3b30`, due today
  `#ff9500`, due soon `#ffcc00`.
- Claude's colour is `#d97757`.
- Labels under an icon or ring are small caps, as on the rings now.
- Calendars: Work `#0a84ff`, Personal `#30d158`.
- Where you can't show an app icon, show the app's name in its colour (see
  the launchers).

### Pages

- Work is page 1, Home is page 2. The deck starts on Work, except on
  Saturday and Sunday, when it starts on Home.
- The page key on Work (bottom-right) reads `Home ›`, with the number of
  lights on beneath it (`3 on`), and nothing beneath it when none are.
- The page key on Home (bottom-right) reads `‹ Work`; when any Claude
  session needs me it reads `‹ Work` with a Claude-coloured dot and the
  count (`● 2`) beneath, and breathes slowly (2000 ms).
- Tap flips the page. Hold does the same.
- The six dials and their strips are identical on both pages.

### Time of day

There are three looks.

| Look | When |
|---|---|
| Work | Monday to Friday, 08:00 to 18:00 |
| Evening | Every day 18:00 to 22:00, and Saturday and Sunday 08:00 to 18:00 |
| Night | Every day 22:00 to 08:00, or whenever Night mode is on |

- **Work look**: everything as described per key below.
- **Evening look**: the launchers and the shortcuts row (not the toggles)
  are drawn dim grey `#636366`, label and all. Text that is white in the Work
  look is warm white `#ffd9a0`. The Then and Later meeting keys are blank
  unless the meeting is within the next hour. Lights, scenes, audio and
  Claude keys are unchanged.
- **Night look**: every key is black except the clock (dim red `#a00000`),
  a Claude session key that needs me (unchanged), the Home page's light
  keys and scenes (at half their usual brightness), and Night mode itself
  (lit indigo). Black keys still do what they do when pressed. Strips show
  their text in `#a00000`.
- Night mode: tap toggles. While on, the deck is in the Night look whatever
  the time. It turns itself off at 08:00. Its key: a moon, indigo `#5e5ce6`,
  lit when on and dim when off, label `night`.

### Claude Code

Sessions are classified from what Claude Code last reported, by rules, not
by any model at run time:

| State | When | Word | Colour | Motion |
|---|---|---|---|---|
| allow | it's waiting on a permission prompt | `allow?` | orange `#ff9f0a` | breathes, 800 ms |
| asks | it stopped and its last message asks me something (ends in `?`) | `asks` | blue `#0a84ff` | breathes, 1600 ms |
| failed | it stopped with an error | `failed` | red `#ff453a` | still, lit |
| done | it stopped and doesn't ask anything | `done` | green `#30d158` | still, lit |
| working | it's running | `working` | grey `#8e8e93` | still, dim |

- "Needs me" means allow, asks or failed.
- **Session keys (Work row 1, columns 1 to 4).** A ring in the state's
  colour; inside, the minutes since it stopped (`4m`, `1h` from 60 minutes,
  rounded down), or `…` while working; the label is the session's name cut
  to 10 characters, then the state word on a second line if it fits, else
  the name only.
- Which sessions get the four keys: the ones that need me first (allow,
  then asks, then failed), then done, then working; within a state, the one
  waiting longest first. With more than four, the fourth key shows `+N` in a
  grey ring, where N is how many didn't fit including itself, and tapping it
  jumps to the first of those. With fewer than four, the spare keys are
  blank.
- Tap: bring that session's terminal to the front (they run in Ghostty
  under Herdr; if the exact pane can't be targeted, bring Ghostty to the
  front). Payload is the session's id.
- Hold: "seen it". The key stops breathing and stays its colour at a glow
  of 0.3, until that session's state changes, when it behaves normally
  again. A hold does not jump to the session.
- **All of Claude (Work row 1, column 5; also on Home).** A ring in Claude's
  colour with the count of sessions that need me inside, label `claude`.
  Lit when the count is above zero; at zero, dim with `✓` inside and the
  label `all quiet`. Tap: jump to the session that needs me and has waited
  longest; with none, bring Ghostty to the front. Hold: same as tap.
- Before the first data, every Claude key shows `…` in a dim grey ring.
  When the source stops answering: each key keeps what it showed, stops
  breathing, and adds `(stale)` to its label.

### OmniFocus

- **Rings (Work row 1, columns 6 to 8; due today also on Home).** As now:
  the count inside, the label `past due`, `due today` or `due soon`. Zero is
  a dim, still ring. A count lights the ring. Past due with a count breathes
  (1200 ms). Before data, `…` in a dim ring. Stale: `(stale)` after the
  label, the last count kept.
- Due today and due soon follow OmniFocus's own definitions; due soon is
  OmniFocus's setting (two days on my Mac).
- **Tap a ring** (Work page only): row 2 of the Work page shows that list's
  tasks, oldest due first, one key per task, up to eight, starting from the
  left. If there are more than eight, the ninth key shows `+N` and tapping it
  opens OmniFocus on that list. With eight or fewer, the rest of the row is
  blank. While a ring's row is open, that ring is lit even at zero.
- A task key: the title, cut to two lines of about ten characters with `…`,
  flagged tasks with a small orange flag `⚑` before the title.
- Tap a task: the row shows, from the left, the task's title (up to three
  lines), `Done` (green), `Tomorrow` (blue), `Open` (grey), `Back` (grey),
  and the rest blank.
  - `Done` completes the task, and the row goes back to the list without it.
    When the list is empty, the row closes.
  - `Tomorrow` sets the task's defer and due dates to tomorrow at 09:00, and
    the row goes back to the list without it.
  - `Open` opens the task in OmniFocus and closes the row.
  - `Back` goes back to the list.
- Tap the open ring again: the row closes. Tap another ring while one is
  open: the row shows that list instead.
- The row closes by itself after 20 seconds with no tap on it, and my
  launchers come back as they were.
- **Hold a ring**: opens OmniFocus on that list (`omnifocus:///perspective/Past%20Due`,
  `…/Due%20Today`, `…/Due%20Soon`; I have perspectives with those names).
  No row opens.
- If the task list is stale while the row is open, the row stays, and the
  first task key's label gets `(stale)`. `Done` and `Tomorrow` still fire.
- **Quick entry (Work row 1, column 9)**: the text `+ task` in OmniFocus
  purple `#bf5af2`, label `omnifocus`. Tap opens OmniFocus's quick entry
  window. Hold opens OmniFocus on its Inbox.

### Launchers (Work row 2)

| Column | Key text | Colour | Tap | Hold |
|---|---|---|---|---|
| 1 | `Ghostty` | `#5e5ce6` | open or front Ghostty | new Ghostty window |
| 2 | `Code` | `#0a84ff` | open or front VS Code | new VS Code window |
| 3 | `Chrome` | `#ffd60a` | open or front Chrome | new Chrome window |
| 4 | `Slack` | `#bf5af2` | open or front Slack | same as tap |
| 5 | `Reviews` | `#f5f5f7` | open `https://github.com/pulls/review-requested` in Chrome | same as tap |
| 6 | `Zoom` | `#2d8cff` | open or front Zoom | same as tap |
| 7 | `Dev` | `#40c8e0` | open Finder on `~/Development` | new Finder window there |
| 8 | `Activity` | `#30d158` | open or front Activity Monitor | same as tap |
| 9 | `1Pass` | `#3b66bc` | open or front 1Password | same as tap |

- App icon if you can, else the key text in the app's colour on black.
- Bundle ids: `com.mitchellh.ghostty`, `com.microsoft.VSCode`,
  `com.google.Chrome`, `com.tinyspeck.slackmacgap`, `us.zoom.xos`,
  `com.apple.finder`, `com.apple.ActivityMonitor`, `com.1password.1password`.
- A launcher shows nothing live. It looks the same open or closed.

### Toggles and shortcuts (Work row 3)

| Column | Key | Look | Tap | Hold |
|---|---|---|---|---|
| 1 | Mic | mic icon; muted: grey `#8e8e93` mic with a slash, label `muted`; live: red `#ff453a` mic, lit, label `live` | toggle mute | live while held, muted on release |
| 2 | Do Not Disturb | moon; on: purple `#bf5af2`, lit, label `dnd on`; off: dim grey, label `dnd` | toggle | same as tap |
| 3 | Keep awake | cup; on: yellow `#ffd60a`, lit, label `awake`; on for a time: label is the time left (`58m`); off: dim grey, label `sleep ok` | toggle (on means indefinitely) | on for 60 minutes, then off by itself |
| 4 | Dark mode | half-circle; dark: white, label `dark`; light: yellow `#ffd60a`, label `light` | toggle | same as tap |
| 5 | Screenshot | `⇧⌘5`, label `shot` | send ⇧⌘5 | same as tap |
| 6 | Lock | padlock, label `lock` | send ⌃⌘Q | same as tap |
| 7 | Displays off | `☾`, label `displays` | run `pmset displaysleepnow` | same as tap |
| 8 | Paste plain | `⌥⇧⌘V`, label `plain` | send ⌥⇧⌘V | same as tap |
| 9 | Mission Control | `⌃↑`, label `spaces` | send ⌃↑ | same as tap |

- Mic, Do Not Disturb and Dark mode show what the Mac reports, not what I
  last pressed. After a tap the key changes at once, then follows the Mac
  when it next reports.
- If Do Not Disturb can't be read, the key keeps its own idea of whether it's
  on, from my taps, and never says `(stale)`.
- Toggling Do Not Disturb runs my Shortcuts `Focus On` and `Focus Off`.
- Keep awake runs `caffeinate -di` while on and stops it when off.
- Stale: the mic and dark mode keys add `(stale)` to their label and keep
  their last state. Before data: the icon in dim grey with label `…`.

### Meeting mode (borrows Work row 3)

- **Meeting key (Work row 4, column 5).** Off: text `meeting`, dim grey. On:
  the meeting's title cut to two lines, on blue `#0a84ff` lit, label `tap to
  end`. Tap toggles meeting mode.
- Meeting mode also turns on by itself when a Work-calendar meeting I've
  accepted, with a video link, reaches its start time while the deck is
  running. A deck that starts in the middle of such a meeting leaves meeting
  mode off until I tap Meeting. It turns off by itself five minutes after
  that meeting's end, or when I tap Meeting or `Done`.
- On entering, the left and right key lights go on at 70% and 5600 K. On
  leaving, nothing changes back.
- While on, Work row 3 shows, left to right:

| Column | Key | Look | Tap | Hold |
|---|---|---|---|---|
| 1 | Mic | as the mic toggle | toggle mute | live while held |
| 2 | Camera | `cam`, white | Zoom ⌘⇧V, Meet ⌘E | same as tap |
| 3 | Hand | `✋` | Zoom ⌥Y, Meet ⌃⌘H | same as tap |
| 4 | Share | `share` | Zoom ⌘⇧S; on Meet the key is blank and does nothing | same as tap |
| 5 | Notes | `notes` | open a new Apple Note titled with the meeting's title and date | same as tap |
| 6 | Time left | `18m` left of the meeting; white over 5 minutes, orange `#ff9f0a` 5 to 1, red `#ff453a` breathing under 1; past the end, `over` in red | nothing | nothing |
| 7 | Next | `next 11:30` and the next meeting's title cut short; `free` if none today | nothing | nothing |
| 8 | Leave | `leave`, red `#ff453a` | shows `hold` for one second, does nothing else | Zoom ⌘W then Return; Meet ⌘W; then meeting mode ends |
| 9 | Done | `done`, grey | ends meeting mode, the meeting continues | same as tap |

- Which app the meeting is on comes from its video link: `zoom.us` is Zoom,
  `meet.google.com` is Meet.
- The toggles under the row keep their state while it's borrowed and come
  back as they were.

### Calendar keys (Work row 4)

- Events that count: today's, not all-day, not declined. Tentative events
  count and show `?` after the title.
- **Next (column 1).** The current meeting if one's on, else the next one.
  - On now: the title (two lines), `ends 11:00`, in the calendar's colour,
    lit.
  - Starts in more than 60 minutes: `13:30` and the title, dim grey.
  - 15 to 60 minutes: `in 25m` and the title, in the calendar's colour,
    lit.
  - 5 to 15 minutes: `in 9m`, orange `#ff9f0a`, lit.
  - Under 5 minutes, and the first 5 minutes after the start: `now`, red
    `#ff453a`, breathing (1000 ms).
  - Nothing left today: `free`, dim green, label `no more today`.
- **Then (column 2) and Later (column 3).** The next two events after Next:
  `14:00` and the title, in the calendar's colour, dim. Blank when there's
  none.
- **Free (column 4).** `free until 11:30` (until the next event starts), or
  `busy until 11:00` while one's on, or `free rest of day`. White, label
  `calendar`.
- Tap on any calendar key: if the event has a video link and starts within
  10 minutes or is on now, join it (open the link); otherwise open it in
  Calendar. Hold: always open it in Calendar.
- Before data: `…`, dim. Stale: the key shows the event's start time instead
  of a countdown (`11:30`), adds `(stale)` to its label, and never breathes.

### Focus timer (Work row 4, column 6, and dial 6)

- One timer, shown on both the key and dial 6's strip.
- Length: 5 to 90 minutes in steps of 5, starting at 25.
- Key: stopped, `25:00` in a dim ring, label `focus`. Running, the time
  left (`18:42`) in a lit indigo `#5e5ce6` ring. Paused, the time left in a
  dim indigo ring, label `paused`. Done, `done` in a green ring breathing
  (600 ms) for 30 seconds, then stopped at the set length.
- Key tap: start, or pause, or resume. Key hold: reset to the set length.
- Starting turns Do Not Disturb on. Finishing turns it off, flashes the desk
  bar green `#30d158` three times (on 300 ms, off 300 ms), then puts the
  desk bar back as it was, and plays the macOS sound `Glass`. Pausing or
  resetting does none of that.

### Clock (Work row 4, column 7, and Home)

- `10:40` large, with the weekday and date `Mon 2 Nov` small beneath.
  24-hour. White in the Work look, warm white in the Evening look, dim red in
  the Night look.
- Tap: open the Clock app. Hold: same.

### Govee lights (Home row 1)

| Column | Light | Label |
|---|---|---|
| 1 | Desk bar | `desk` |
| 2 | Left key light | `key L` |
| 3 | Right key light | `key R` |
| 4 | Floor lamp | `floor` |
| 5 | Bookshelf strip | `shelf` |
| 6 | Bedroom lamp | `bedroom` |

- The desk bar's key is also on Work row 4, column 8.
- On: a bulb in the light's current colour (a white temperature drawn as its
  colour: 2700 K `#ffb46b`, 4000 K `#ffd6aa`, 5000 K `#ffe4ce`, 5600 K
  `#fff0e0`, 6500 K `#ffffff`; between, the nearest), glow from its
  brightness (brightness ÷ 100), label the light's label.
- Off: a dim grey bulb, label the light's label.
- Offline: a grey bulb with a slash, label `offline`. Tap does nothing.
- Tap: toggle the light. The key shows the new state at once, and follows
  the light's reported state from the next report on. If the toggle fails,
  the key goes back to what the light reports.
- Hold: the Govee dial now drives this light (its strip names it). The held
  light's key shows a small `◉` above the bulb while it's the dial's light.
- **All off (column 7).** `3 on` (the number of lights on, not counting
  offline) in a dim white ring, lit when above zero; `all off` dim at zero.
  Tap turns every light off. Hold: same.
- **Follow the sun (column 8).** A sun, yellow `#ffd60a`, lit when on, dim
  when off, label `sun`. Tap toggles. While on, every 10 minutes from 16:00
  to 22:00, the desk bar and both key lights get a temperature going
  straight from 5000 K at 16:00 to 2700 K at 22:00 (rounded to 100 K); their
  brightness is left alone. Outside 16:00 to 22:00 it does nothing.
- Before data: dim grey bulbs, label `…`. Stale: each light key keeps its
  last look and adds `(stale)` to its label; tapping still sends the toggle.

### Scenes (Home row 2)

| Column | Scene | Swatch | Desk bar | Key lights (both) | Floor | Shelf | Bedroom |
|---|---|---|---|---|---|---|---|
| 1 | Focus | `#ffe4ce` | 100%, 5000 K | 70%, 5600 K | off | off | unchanged |
| 2 | Relax | `#ffb46b` | 40%, 2700 K | off | 50%, `#ff8c3c` | 30%, `#ff7828` | unchanged |
| 3 | Movie | `#0a84ff` | off | off | off | 10%, `#0a84ff` | unchanged |
| 4 | Sunset | `#ff5e3a` | 30%, `#ff5e3a` | off | 40%, `#ff8c3c` | 40%, `#ff375f` | unchanged |
| 5 | Party | `#bf5af2` | Govee scene `Rainbow` | off | 100%, `#bf5af2` | Govee scene `Rainbow` | unchanged |
| 6 | Goodnight | `#5e5ce6` | off | off | off | off | 10%, 2200 K |

- A scene key is a ring in its swatch colour with the scene's name as its
  label and nothing inside. Lit when the lights it names all match it
  (on or off as listed, brightness within 5 points, temperature within
  200 K, colour exact, Govee scene by name); dim otherwise. "Unchanged"
  lights don't count. More than one can be lit if they all match.
- Tap: apply the scene. Hold: same.
- **Lights-off timer (column 7).** `off`, dim grey, label `timer`. Tap
  cycles 15 → 30 → 60 → off. While set, the time left (`28m`) in a lit
  indigo ring. At zero every light goes off and the key returns to `off`.
  Hold: cancel (back to `off`).

### Audio outputs and music (Home row 3)

| Column | Key | Output name the Mac reports |
|---|---|---|
| 1 | `Mac` | `MacBook Pro Speakers` |
| 2 | `Display` | `Studio Display Speakers` |
| 3 | `AirPods` | `AirPods Pro` |
| 4 | `HomePod` | `Living Room HomePod` |

- Output keys: a speaker icon; the current one teal `#40c8e0` and lit;
  the others white and dim; one that isn't connected is dark grey
  `#3a3a3c` with the label `not here`, and a tap on it does nothing. Tap a
  connected one to switch to it. Hold: same as tap.
- **Previous (5)**: `⏮`. Tap: previous track. Hold: same.
- **Play/pause (6)**: `▶` when paused or stopped, `❚❚` when playing. Tap
  toggles. Hold: same.
- **Next (7)**: `⏭`. Tap: next track. Hold: same.
- **Now playing (8)**: the title, scrolling sideways when it's longer than
  about ten characters, the artist small beneath. Nothing playing: `—`, dim.
  Tap: bring Music to the front. Hold: same.
- **Love (9)**: a heart; loved: pink `#ff375f` filled and lit; not loved:
  outline, dim. Tap toggles love on the current song. Nothing playing:
  dim, and a tap does nothing.
- Music is Apple Music (the Music app).
- Stale: each key keeps its last look with `(stale)` in its label. Before
  data: `…`.

### Home bottom row

| Column | Key |
|---|---|
| 1 | Away: `away` in red `#ff453a`. Hold: every light off, Music paused, mic muted, then the Mac locks, in that order (lock last). Tap: the key shows `hold` for one second. |
| 2 | Night mode (see Time of day) |
| 3 | Clock |
| 4 | Next meeting (the same key as Work row 4, column 1) |
| 5 | All of Claude |
| 6 | Due today ring |
| 7 | Do Not Disturb |
| 8 | Mic |
| 9 | `‹ Work` |

### The dials

**Dial 1, volume.**
- Turn: one tick is 2 points, 0 to 100.
- Press: mute or unmute. Hold: switch to the next connected output, in the
  order Mac, Display, AirPods, HomePod, wrapping round.
- Strip: the output's short name on the first line, the level on the second
  (`Display` / `45`), or `muted`. A bar under it, filled to the level, if
  you can.
- The level starts from what the Mac reports and follows it when it changes
  outside the deck.
- Stale: keeps working from the last level and adds `?` after the output's
  name.

**Dial 2, music.**
- Turn: one tick is 5 seconds forward or back in the song.
- Press: play or pause. Hold: next track.
- Strip: the title (scrolling if long), the artist, and `1:35 / 5:30`.
  Nothing playing: `nothing playing`.

**Dial 3, Govee.**
- Drives the desk bar until I hold a light's key on the Home page, then that
  light, until I hold another.
- Modes, in order: brightness (1 to 100, a tick is 2 points), warmth (2700
  to 6500 K, a tick is 100 K), colour (hue 0 to 360 at full saturation, a
  tick is 5°, wrapping). Press: the next mode. After 10 seconds without a
  turn or press, back to brightness.
- Hold: turn the light on or off.
- Strip: the light's label, the mode, the value (`desk` / `bright 80`,
  `warm 5000K`, `hue 210°`), the slice tinted the light's current colour.
  Off: `desk` / `off`. Offline: `desk` / `offline`, and turns do nothing.
- The values start from what the light reports.

**Dial 4, key lights.**
- Turn: both key lights up or down 2 points a tick, keeping the difference
  between them, each kept within 1 to 100.
- Press: both on, or both off (if either is on, both go off).
- Hold: balance mode. A tick moves 1 point from one light to the other
  (turning right brightens the right one). Hold again, or 5 seconds without
  a turn, and it's back to dimming.
- Strip: `key lights` / `60%` when they match; `L 55 · R 65` when they
  don't, or in balance mode with `balance` above it; `key lights` / `off`.
  If one is offline: `R offline` and turns drive the other alone.

**Dial 5, calendar.**
- Strip: the event on now or next, as `now · 1:1 with Sam` / `ends 11:00`
  or `11:30 · Design review` / `in 50m`. Nothing left: `free` / `rest of
  day`. All-day events show on the first line before the rest (`🎂 Sam's
  birthday`) when nothing's on now.
- Turn: step through today's remaining events, one per tick, and back to
  now. Back to now after 15 seconds without a turn.
- Press: join the event shown (open its video link); with no link, open it
  in Calendar.
- Hold: for 10 seconds, all six slices show my day as one timeline from
  08:00 to 18:00 (100 minutes a slice), each event a block in its calendar's
  colour with its title, a red line at now. Then each slice goes back to its
  own dial. Any turn or press on any dial ends it early.
- Stale: the event's time instead of a countdown, and `(stale)` on the
  second line.

**Dial 6, focus timer.** See Focus timer above.
- Turn, while stopped: change the length, 5 minutes a tick. While running
  or paused, turns do nothing.
- Press: start, pause or resume. Hold: reset.
- Strip: `focus` / `25:00`, counting down each second while running;
  `paused` / `18:42`; `done` in green for 30 seconds.

### Where things come from

- **OmniFocus**: whatever route the integrations guide recommends. I have
  the perspectives named above.
- **Claude Code**: my sessions run with hooks that write one JSON file per
  session into `~/.claude/deck/sessions/`, updated on every hook event, as in
  the test data below. Read those.
- **Calendar**: macOS Calendar has my Google work calendar and my iCloud
  personal calendar. Read it whichever way you recommend, with at most one
  permission prompt.
- **Audio**: macOS. `SwitchAudioSource` is installed from Homebrew.
- **Music**: the Music app.
- **Govee**: Govee's developer API. My key is stored as the secret
  `goveeApiKey` in the LiquiDeck secret store. Don't read it; tests use a
  stand-in. Govee allows about 10,000 calls a day, so don't poll faster than
  once a minute.
- **Focus, dark mode, keep awake, lock, displays, shortcuts**: macOS, with
  my Shortcuts `Focus On` and `Focus Off`.
- Every app opens in its normal place; nothing needs a particular screen.

### What's on a key at zero, in one place

| Key | At zero |
|---|---|
| OmniFocus rings | dim, still ring, `0` inside |
| All of Claude | dim, `✓`, `all quiet` |
| Claude session keys | blank when there's no session |
| All off | `all off`, dim |
| Next meeting | `free`, dim green |
| Then / Later | blank |
| Volume dial | `0`, not muted |
| Lights-off timer | `off` |
| Love | dim outline |
| Home page key | `Home ›` with nothing beneath |

## What each app serves in a test

Every test uses this data and nothing else. Field names are mine; shape them
however suits the build. The clock in every test is **Monday 2 November 2026,
10:40:00** local time unless a case says otherwise. Times below are local.

### OmniFocus

**Normal.** Counts: past due 3, due today 5, due soon 2. Tasks:

| List | id | title | project | due | flagged |
|---|---|---|---|---|---|
| past due | `of-101` | Renew passport application | Admin | 2026-10-30 17:00 | yes |
| past due | `of-102` | Reply to Priya about the API review | LiquiDeck | 2026-11-01 12:00 | no |
| past due | `of-103` | Expense October travel | Admin | 2026-10-31 17:00 | no |
| due today | `of-201` | Write the migration plan for the session store and circulate it to the platform team | Platform | 2026-11-02 17:00 | yes |
| due today | `of-202` | Book flights to Lisbon | (none) | 2026-11-02 12:00 | no |
| due today | `of-203` | Review ofocus-sdk PR | ofocus | 2026-11-02 15:00 | no |
| due today | `of-204` | Call the vet | Home | 2026-11-02 18:00 | no |
| due today | `of-205` | Pay the gardener | Home | 2026-11-02 23:59 | no |
| due soon | `of-301` | Draft the Q1 roadmap | LiquiDeck | 2026-11-03 17:00 | no |
| due soon | `of-302` | Renew domain names | Admin | 2026-11-04 09:00 | yes |

**Variants.**
- All clear: every count 0, every list empty.
- Long list: past due 12, the three tasks above plus `of-104` to `of-112`
  titled `Old task 4` to `Old task 12`, due 2026-10-20 to 2026-10-28 at
  09:00, one a day, none flagged.
- Not running: the first refresh fails with `OmniFocus is not running`.
- Goes away: Normal, then the next refresh fails with `OmniFocus is not
  running`.
- Recovers: Goes away, then Normal again with past due 2 (`of-101` gone).

### Claude Code sessions

One record per session, as the hook files say it. `event` is the last hook
event: `running` (a tool or turn is in progress), `permission` (a
permission prompt is showing), `stop` (the turn ended), `stop_failure` (the
turn ended on an error). `message` is the last thing Claude said, or the
prompt's text. `since` is when that event happened.

**Normal.**

| id | name | event | message | since |
|---|---|---|---|---|
| `s-1` | liquideck | permission | Claude needs your permission to use Bash | 10:36 |
| `s-2` | ofocus-sdk | stop | Should I also bump the minor version? | 10:31 |
| `s-3` | macts | running | Running the test suite | 10:39 |
| `s-4` | dotfiles | stop | Done. The chezmoi template renders on both machines. | 10:12 |

Expected order on the keys: liquideck (allow, `4m`), ofocus-sdk (asks,
`9m`), dotfiles (done, `28m`), macts (working, `…`).

**Variants.**
- Quiet: no sessions.
- One failed: Normal with `s-3` changed to `stop_failure`, message `API
  Error: 529 overloaded`, since 10:38.
- Busy: Normal plus `s-5` platform-api, `permission`, `Claude needs your
  permission to use Edit`, 10:20; and `s-6` scratch, `stop`, `Which branch
  should I use?`, 10:05.
- Long wait: Normal with the clock at 11:50 (liquideck waiting `1h`).
- Unreadable: the first refresh fails with `cannot read
  ~/.claude/deck/sessions`.
- Goes away: Normal, then a refresh fails with the same message.

### Calendar

**Normal** (today, Monday 2 November 2026):

| id | title | start | end | calendar | my answer | video link | all day |
|---|---|---|---|---|---|---|---|
| `ev-0` | Sam's birthday | 2 Nov | 2 Nov | Personal | accepted | none | yes |
| `ev-1` | Standup | 09:00 | 09:15 | Work | accepted | `https://zoom.us/j/111` | no |
| `ev-2` | 1:1 with Sam | 10:30 | 11:00 | Work | accepted | `https://meet.google.com/abc-defg-hij` | no |
| `ev-3` | Design review: deck layouts | 11:30 | 12:30 | Work | accepted | `https://zoom.us/j/333` | no |
| `ev-4` | Lunch | 12:30 | 13:00 | Personal | accepted | none | no |
| `ev-5` | Brown bag (optional) | 13:00 | 13:30 | Work | declined | `https://zoom.us/j/555` | no |
| `ev-6` | Interview debrief | 14:00 | 14:30 | Work | tentative | `https://zoom.us/j/666` | no |
| `ev-7` | Focus block | 15:00 | 16:00 | Work | accepted | none | no |
| `ev-8` | Dentist | 16:30 | 17:00 | Personal | accepted | none | no |

At 10:40 Next is `1:1 with Sam`, on now, `ends 11:00`; Then is the design
review; Later is Lunch; Free reads `busy until 11:00`.

**Clock variants on Normal.**
- At 10:40 meeting mode is off: the 1:1 started before the deck did.
- 11:27: Next is the design review, `now`, breathing red; Free reads `free
  until 11:30`; meeting mode is off.
- Starting at 11:27 and moving the clock on: at 11:30 the design review
  starts and meeting mode comes on, with `60m` left on its Time left key; at
  12:35 meeting mode goes off by itself.
- 16:45: Next is Dentist, on now; Then and Later are blank.
- 17:30: Next is `free`.
- 19:15: the Evening look.
- 23:30: the Night look.
- Saturday 7 November 2026, 10:00, with no events: the Evening look; the
  deck starts on Home.

**Variants.**
- Empty day: no events.
- Unreadable: the first refresh fails with `Calendar access was not
  granted`.
- Goes away: Normal, then a refresh fails with `Calendar is not
  responding`.

### Audio

**Normal.** Volume 45, not muted, output `Studio Display Speakers`;
connected outputs `MacBook Pro Speakers`, `Studio Display Speakers`, `AirPods
Pro`, `Living Room HomePod`; mic muted.

**Variants.**
- Muted: Normal with muted.
- No AirPods: Normal without `AirPods Pro` in the connected outputs.
- On AirPods: output `AirPods Pro`, volume 30.
- Live: Normal with the mic not muted.
- Silent: volume 0, not muted.
- Changed outside: Normal, then volume 60 (I used the keyboard).
- Unreadable: a refresh fails with `audio route unavailable`, first or
  after Normal.

### Music

**Normal.** Playing; `Teardrop` by Massive Attack from `Mezzanine`; at 95 s
of 330 s; not loved.

**Variants.**
- Paused: Normal, paused.
- Nothing: nothing playing.
- Long title: playing `Pyramid Song (Live at the Ether Festival, Royal
  Festival Hall)` by Radiohead, at 12 s of 301 s, loved.
- Not running: a refresh fails with `Music is not running`.

### Govee

**Normal.**

| id | light | online | on | brightness | colour |
|---|---|---|---|---|---|
| `desk` | Desk bar | yes | yes | 80 | 5000 K |
| `keyL` | Left key light | yes | yes | 60 | 5600 K |
| `keyR` | Right key light | yes | yes | 60 | 5600 K |
| `floor` | Floor lamp | yes | no | 40 | `#ff8c3c` |
| `shelf` | Bookshelf strip | yes | yes | 30 | `#5e5ce6` |
| `bedroom` | Bedroom lamp | no | no | 10 | 2200 K |

Four lights on (desk, both key lights, shelf). No scene matches.

**Variants.**
- Focus on: desk 100% 5000 K; both key lights 70% 5600 K; floor and shelf
  off; bedroom offline. Focus is lit.
- Movie on: shelf 10% `#0a84ff`, everything else off, bedroom online and
  off. Movie is lit.
- Party on: desk and shelf on, Govee scene `Rainbow`; floor 100% `#bf5af2`;
  key lights off. Party is lit.
- Key lights apart: Normal with left at 55 and right at 65.
- Right key light offline: Normal with `keyR` offline.
- All off: every light off, all online.
- Rate limited: a refresh fails with `Govee API 429: rate limit exceeded`,
  first or after Normal.
- Toggle fails: Normal, and turning `floor` on fails with `Govee API 400:
  device not responding`.

### Mac settings

**Normal.** Do Not Disturb off; dark mode on.

**Variants.**
- Do Not Disturb on.
- Light mode.
- Do Not Disturb unreadable: Do Not Disturb can't be read, dark mode on.

### Things the deck keeps itself

Keep awake, the focus timer, the lights-off timer, Night mode, follow the
sun, meeting mode, the Govee dial's chosen light and the "seen it" marks
start off, at 25 minutes, off, off, off, off, the desk bar and none.

## Counts

- Keys placed: 36 on Work (every slot), 33 on Home (all but row 1 column 9
  and row 2 columns 8 and 9): **69 keys**.
- Keys a mode borrows: up to 9 on Work row 2 (OmniFocus tasks) and 9 on Work
  row 3 (meeting mode): **18**, over keys already counted above.
- Dials: **6**, each with its strip slice.
- Apps that serve data: **7** (OmniFocus, Claude Code, Calendar, Audio,
  Music, Govee, Mac settings), plus the clock.
