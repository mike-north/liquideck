---
name: draw-a-key
description: This skill should be used when writing what a LiquiDeck key, dial slice or strip layer draws, on `@liquideck/core`. Typical triggers are a key's look, a look that changes with a status, a picture the framework's parts do not draw, cutting text to a width, scrolling long text, motion such as a breathing ring or a sliding toast, a date or time in a label, and the deck's look by time of day or mode. It gives the drawing tree, the parts, how to write a date on a key, declared animation, lookup tables for looks, and the deck style by role.
---

# Draw a key

What a control draws is a tree of nodes. It is a curated subset of SVG, plus
one framework node, `animate`, that the deck evaluates against its clock.
Every control's `show` is a pure function of what `read` returned, so a
picture depends only on the data, the UI state and the clock the control
read. `null` is a blank key, or a strip layer that is not showing.

A key draws into 144 × 144, a dial's slice of the strip into 200 × 100, and the
strip layer into 1200 × 100, which the deck cuts into the six slices. Nothing
may cross a slice boundary on the device.

## The frame form

Pictures are written as JSX. The project's `tsconfig.json` sets `"jsx": "react-jsx"` and `"jsxImportSource": "@liquideck/core"`, and a file that draws ends in `.tsx`. There is no React and no runtime dependency. `<rect width={10} height={10} />` is the node `{ type: "rect", width: 10, height: 10 }`, and `<Ring … />` is exactly `Ring({ … })`. Children are flattened, and the nothing a condition yields (`false`, `null`, `undefined`) is dropped, so `{count > 0 && <path … />}` draws the path only when there is a count. There are no hooks: a component is a function from props to a node.

The elements are `g`, `rect`, `circle`, `ellipse`, `line`, `path`, `polygon`,
`text`, `tspan`, `defs`, `linearGradient`, `radialGradient`, `stop` and
`clipPath`. They share paint (`fill`, `stroke`, `strokeWidth`,
`strokeLinecap`, `strokeDasharray`), `opacity`, a static `transform` and a
`clipPath`. Colours are hex. A face component types a colour it takes as
`Color` (`#${string}`) from `@liquideck/core`, or as `Paint` when it may
also be `"none"` or a gradient. A plain `string` is refused by `fill` and
`stroke`, so a props type that says `string` does not compile. There is no canvas: anything the parts do not
draw is drawn as shapes, and even a game is many small positioned shapes.

**Text takes its colour from the design's palette.** A design's palette sets the colour of every text the design does not colour itself, so a text the design leaves uncoloured is the palette's text colour. The parts draw a text with no colour in white, so a design whose text colour is not white gives that colour once, through its style (`recolorWhiteText` repaints white text and leaves shapes; `recolorWhite` repaints white shapes too) or a shared constant, not on each word. Show secondary text (an artist under a title, a count, a stale note) with a label, a smaller size or dimming, never with a colour the design did not name. A grey word in the examples is that example design's own choice, marked as such where it is drawn; copy the habit of not colouring each word, not the grey.

## The parts

Draw with the framework's parts first. They follow the paint conventions the
deck style relies on:

- `Ring`: a ring in a colour with text inside and a label beneath. `glow` 0
  is dim and 1 is lit; `breathe` is a period.
- `Icon`: a named icon, with a label beneath and an optional mark above.
- `Words`: text fitted to the key, wrapped to three lines at most, with an
  optional label. `maxLines` (1, 2 or 3) lowers that limit: when the design
  wants a title on one or two lines, set it, and the text is cut with `…`
  past it. Never wrap the text by hand to get fewer lines.
- `Lines`: a strip slice's lines of text, with an optional tint and bar.
- `scroll` on `Words` or `Lines` keeps long text readable over time instead
  of cutting it. Text shrinks to fit one line, no smaller than the width
  floor listed below; text that fits at that floor stays still.
- `Animate` and `Breathe`: motion (below).

Plan text in device pixels. The measure is Helvetica Bold's glyph advances:
add the advances in thousandths of the font size, then multiply by the font
size and divide by 1000 for a line's width. Some common advances are:

| Glyphs                                      | Advance units                   |
| ------------------------------------------- | ------------------------------- |
| `I`, `i`, `j`, `l`, space                   | 278                             |
| `0`–`9`, `a`, `c`, `e`, `s`                 | 556                             |
| `b`, `d`, `g`, `h`, `n`, `o`, `p`, `q`, `u` | 611                             |
| `m`, `w`, `M`, `W`                          | 889, 778, 833, 944 respectively |
| `…`                                         | 1000                            |

The [Helvetica Bold AFM widths](https://github.com/foliojs/pdfkit/blob/master/lib/font/data/Helvetica-Bold.afm)
are the source of the advances (`WX`) for core's fixed set: printable ASCII,
Latin-1 letters and symbols (including non-breaking space), `Œ`, `œ`, and
`…`, `—`, `–`, `‘`, `’`, `“`, `”`, `•`, `€`. Forms with non-enclosing
combining marks use their measured base's advance; `ď`, `ľ` and `ť` instead
have their own advances.
Any glyph outside that set counts 1000 units, one full font size, even if
the AFM lists an advance for it. This includes emoji, `◉`, `✋` and arrows.
A glyph is one user-perceived character, so an emoji made of several code
points still counts once. Most capitals, `m` and `w` are wide, and `I`,
`i` and `l` narrow, so a character count cannot predict fit.

Spacing combining marks after a measured character add no width to the
measure but can take space when drawn. Text in `Words`, `Ring`, `Lines`,
labels and `Icon`'s mark, as well as text cut with `cutLine`, can therefore
overflow its box.

| Text                                            | Width (px) | Height (px)                     | Line limit                        |
| ----------------------------------------------- | ---------- | ------------------------------- | --------------------------------- |
| `Icon`'s mark                                   | 120.96     | 16 (fixed font size)            | 1; cut without shrinking          |
| `Icon` or `Words` label                         | 120.96     | 17                              | 1                                 |
| `Ring` label                                    | 120.96     | 17; 37.4 for two lines          | 1; up to 2 after `\n`             |
| `Words` without a label                         | 120.96     | 120.96                          | `maxLines`, within the height     |
| `Words` with a label                            | 120.96     | 95.04                           | `maxLines`, within the height     |
| Inside a `Ring` with no label or one label line | 61.632     | 61.632                          | 1                                 |
| Inside a `Ring` with two label lines            | 52.416     | 52.416                          | 1                                 |
| Each line of `Lines`                            | 176        | 80 for the block; 64 with a bar | One per nonempty entry in `lines` |

Multiline text's baselines are 1.2 font sizes apart. `Words` takes
`maxLines` of 1, 2 or 3, with 3 as the default; the box's height at the
chosen size can allow fewer. A `Ring` label asks for a second line with
`\n`; whitespace after its last word, including a trailing `\n`, adds no line.

A label's font size runs from 17 down to 10 px. `Words` uses 32 down to
12 px normally, 56 down to 14 for `size="large"`, and 20 down to 10 for
`size="small"`. `Ring` caps its inner text at 46.08 px (the largest chosen
integer size is 46) and shrinks to 10. These parts wrap at spaces. If text
still needs more lines at the smallest size, they keep only the allowed
lines. The last kept line loses glyphs from its end until it fits beside
`…`; that removed suffix can span words. A word wider than a line is
itself cut with `…`.

`Lines` shares one size across its lines and cuts each without wrapping.
It caps the size at 40 px for one line, or 30 for several, reduced further
by the block's height. Width can shrink the text to 12 before it is cut;
when many lines lower the height's cap below 12, that lower size is used.

For a key, start with what the title must show:

- If every word must be readable and a still block could cut it, set
  `scroll`. It draws one line; remove `maxLines` or set it to 1. Combining
  `scroll` with `maxLines` 2 or 3 throws a `RangeError`.
- Otherwise keep the still block, or set `maxLines` when the design needs
  fewer lines and a visible prefix is sufficient.
- If the design requires both several lines and every word, resolve the
  tradeoff with the user as in [before-any-code](../before-any-code/SKILL.md).

The label beneath `Words` never scrolls and keeps its usual fitting.

For a slice, use ordinary `Lines` when its fitted or cut entries are
sufficient. Choose `scroll` when a line needs to be read in full through
motion instead of keeping only the visible prefix.

For positioned SVG, use `cutLine` when a prefix suffices and tell the user
which text is cut. If every word must be readable, use a layout with `Words`
or `Lines` and `scroll`; these parts occupy the full image width. If that
layout does not fit the face, resolve the design with the user and report
the framework limitation to the orchestrating agent.

With `scroll`, `Words` takes one line and shrinks no smaller than 32, 20 or
14 px for `size="large"`, `"normal"` or `"small"`; `maxLines` must be 1 or
left out. `Lines` keeps one shared size, shrinking no smaller than 20 px for
width, though the block's height can require a smaller size. Each line
still too wide scrolls independently.

Both parts move at 2.5 font sizes a second, with travel rounded up to the
beat and a 1.5-second `dwell` at each end. A key sends no new images during
its title's dwell unless something else changes. Each scrolling line of a
slice dwells independently; a slice sends no new images only while all its
scrolling lines dwell at once, unless something else changes. These are
fixed values of the parts.
Motion follows the deck clock's zero, so a new title may appear partway
through its scroll and changing it does not restart the motion.

From [`src/keys/scrolling.tsx`](../../examples/src/keys/scrolling.tsx):

```tsx
export function titleKey(title: string, artist: string) {
  return key({ show: () => <Words text={title} label={artist} scroll /> });
}
```

From [`src/keys/scrolling.tsx`](../../examples/src/keys/scrolling.tsx):

```tsx
export function trackDial(lines: readonly string[]) {
  return dial({ show: () => <Lines lines={lines} scroll /> });
}
```

<a id="testing-a-scrolling-picture"></a>

Compare the expected key picture by calling `Words`, and the expected
slice picture by calling `Lines`. That equality alone cannot establish
which text needs to scroll, since the expected picture uses the same part.
Project the live control's `shows` to assert the complete text and that
`moves` is present. With `scroll`, `"A\nB"` is drawn and projects as
`"A B"`; projection also trims whitespace at either end, including
non-breaking spaces retained in the drawing. Use that joined, trimmed text
in the expected `texts`.
For `Words`, the label never scrolls, so `moves` proves that the title moves.
For `Lines`, `texts` includes every line but `moves` describes only the first
animation. A deck test therefore proves that something on the live slice
moves. The part's fitting rule decides which line does: a line moves only
when it does not fit. The test below makes that whole-slice claim.

The test need not advance time to read the text, or restate the period the
part computes from how far the text overflows. Advancing time changes the
rendered position, while `shows` remains the same declared picture.

From [`test/scrolling.test.tsx`](../../examples/test/scrolling.test.tsx):

```tsx
  expect(live.key(0, 0).shows).toEqual(
    <Words text={TITLE} label={ARTIST} scroll />,
  );
  expect(live.dial(1).shows).toEqual(
    <Lines lines={[TITLE, ARTIST, "2:14 / 6:08"]} scroll />,
  );
  expect(projectTree(live.key(0, 0).shows).texts).toEqual([TITLE, ARTIST]);
  expect(projectTree(live.key(0, 0).shows).moves).toBeDefined();
  expect(projectTree(live.dial(1).shows).texts).toEqual([
    TITLE, ARTIST, "2:14 / 6:08",
  ]);
  expect(projectTree(live.dial(1).shows).moves).toBeDefined();
```

A row of tasks shows each title on two lines at most, with its due date
beneath:

From [`src/keys/cascade.tsx`](../../examples/src/keys/cascade.tsx):

```tsx
        choice: key({
          read: (view) => ({ task: readTask(view), now: view.now }),
          show: ({ task, now }) => task === undefined ? null : <Words text={task.title} maxLines={2} label={dueLabel(task.due, now)} />,
          tap: touching(chosen.choose(id)),
        }),
```

A picture the parts do not draw is a component of your own, written once
and drawn by every control that needs it. Draw it on the key's black, with
no background rectangle of its own, and paint first what is in the
picture's colour: the deck style's `recolor` repaints every paint but
black, and a test reads the picture's main colour as its first paint that
is not black, so a tinted or grey background would be both. Draw it dimmed
with an `opacity` on a group around it, so a test reads it as dimmed. A
test asserts its look through its projection (`build-a-key`, step 6).

For text you draw yourself, import `cutLine` from `@liquideck/core` and use
`cutLine(text, { width, fontSize })` with the width left by the margins and
the `fontSize` of the `<text>` drawing it.
It neither wraps nor shrinks: it cuts between glyphs, mid-word if needed,
and returns text that fits as written, less trailing whitespace. Core draws
every `<text>` in `Helvetica, Arial, sans-serif`, so a deck sets no font
family. Draw with `fontWeight="bold"` at that same size to match the Helvetica
Bold advances; Arial Bold, the fallback, has the same advances glyph for
glyph. Another size may overflow or cut short. The spacing-mark limit above
also applies to `cutLine`. Never cut at a character count, because the glyphs
have different widths. For example,
`cutLine("Polish copper lamps tonight", { width: 100, fontSize: 16 })`
is `"Polish cop…"`. A negative or non-finite width, or a zero, negative or
non-finite font size, throws `RangeError`.

At width 120.96 and font size 10, a label showing
`"Polish copper lamps tonight"` wraps away `"tonight"` and draws
`"Polish copper lamps…"`. `cutLine` at that width and size instead keeps
`"Polish copper lamps to…"`, since it has no word wrap. The meter below
leaves 12 px at each side of its 200 px slice:

From [`src/keys/meter.tsx`](../../examples/src/keys/meter.tsx):

```tsx
export function Meter({ share, color, text, lit }: { readonly share: number; readonly color: Color; readonly text: string; readonly lit: boolean }) {
  return (
    <g opacity={lit ? 1 : DIM}>
      <path d={arc(1)} stroke={color} opacity={TRACK} strokeWidth={10} strokeLinecap="round" fill="none" />
      {share > 0 && <path d={arc(Math.min(share, 1))} stroke={color} strokeWidth={10} strokeLinecap="round" fill="none" />}
      <text x={100} y={96} textAnchor="middle" fontSize={18} fontWeight="bold" fill="#ffffff">
        {cutLine(text, { width: 200 - 2 * 12, fontSize: 18 })}
      </text>
    </g>
  );
}
```

## A look that varies by a status is a table

> When a key's look depends on a status, write a table from each status to
> its look (colour, label, glow, motion) and draw one shape from the row;
> keep conditionals for values that are not a status, such as a zero count
> or a stale mark.

Write the table as its rows and end it with `as const`. Give it no type:
TypeScript infers one from the rows, and `as const` keeps each colour a
`Color` rather than a `string`. There is no union of the statuses and no
row type to declare. The lookup still checks the table: a status the table
misses does not compile where the key looks it up, and a field the key
reads must be in every row, so a row with nothing to say for it writes
`undefined`. With a status read from the world as `oneOf(...)`, the lookup
needs no cast:

From [`src/keys/focus.tsx`](../../examples/src/keys/focus.tsx):

```tsx
const STATUS = {
  // The stopped grey is this example design's own choice.
  stopped: { color: "#8e8e93", label: "focus", lit: false, breathe: undefined },
  running: { color: "#5e5ce6", label: "focus", lit: true, breathe: undefined },
  paused: { color: "#5e5ce6", label: "paused", lit: false, breathe: undefined },
  done: { color: "#34c759", label: "focus", lit: true, breathe: 600 },
} as const;

/** "25:00" for a length in milliseconds, rounded up to the second. */
const mmss = (ms: number) => {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
};

/** What both views read: the status, the time left and the length set, from the record, dial 6 and the clock. */
const readFocus = (view: View) => {
  const record = view.data(focus).value ?? { endsAt: undefined, pausedLeftMs: undefined, ended: undefined };
  const minutes = view.state(focusLength);
  return { status: focusStatus(record, view.now), left: leftMs(record, minutes, view.now), lengthMs: minutes * 60_000 };
};

type Timer = ReturnType<typeof readFocus>;

/** Start when stopped or done, pause when running, resume when paused. */
const startPause: Press<Timer> = ({ status, left }, view) =>
  status === "running" ? pauseFocus(left) : startFocus({ endsAt: new Date(view.now.getTime() + left) });

export const focusKey = key({
  read: readFocus,
  role: roles.focus,
  show: ({ status, left }) => {
    const { color, label, lit, breathe } = STATUS[status];
    return <Ring color={color} text={status === "done" ? "done" : mmss(left)} label={label} glow={lit ? 1 : 0} breathe={breathe} />;
  },
  tap: startPause,
  hold: resetFocus(),
});
```

Keys that differ only by which list, light or app they show are one factory
with one table, not one file each. A change to the look is then one edit.
The table names the keys: the factory takes `keyof typeof` the table, so the
names are written once, as the table's rows. A name the table lacks does not
compile where `src/deck.ts` calls the factory, and a name the source lacks
does not compile where the key reads the source. `src/deck.ts` places each
key by calling the factory with its name, never by mapping over the table,
so the deck says which key sits where:

From [`src/keys/rings.tsx`](../../examples/src/keys/rings.tsx):

```tsx
const RINGS = {
  pastDue: { color: "#ff3b30", label: "past due", breathe: 1200 },
  dueToday: { color: "#ff9500", label: "due today", breathe: undefined },
  dueSoon: { color: "#ffcc00", label: "due soon", breathe: undefined },
} as const;

export function ring(list: keyof typeof RINGS) {
  const { color, label, breathe } = RINGS[list];
```

From [`src/deck.ts`](../../examples/src/deck.ts):

```ts
  across(0, 0, [ring("pastDue"), ring("dueToday"), ring("dueSoon"), focusKey, nightKey]),
```

When a union of the names already exists because more than one file uses
them, such as the lists a source, a state and a column share, the factory
takes that union and the table is still written without a type. A table
whose rows hold functions that take arguments is the one that has a type,
so the functions' parameters are typed from it: the deck style below.

## A date on a key

A date on a key is written the same way on the device, in the simulator and
in a test, so a reader of the code can say what the key shows:

- **Against the deck's clock.** Read `view.now` and compare with `days` and
  `within` from `@liquideck/core`: `within(due, days(now))` is today,
  `days(now, 1)` tomorrow, `days(now, 2, 6)` the rest of the week. They read
  no clock of their own, so a test that starts the deck at a time fixes the
  label. Never `new Date()` in a key, and no hand-written day arithmetic.
- **In the local zone.** `days`, `Intl.DateTimeFormat` with no `timeZone`,
  and a test deck's `at` are all the zone of the process running the deck:
  the user's Mac on the device. Never write a moment with `toISOString()`
  or in UTC on a key.
- **In a named locale.** Never call `toLocaleDateString()`,
  `toLocaleTimeString()` or `Intl.DateTimeFormat` without a locale. Node
  takes its default from `LANG`, which the plugin's environment lacks, so on
  the device the default is `en-US` whatever the Mac's region, while a test
  run in a terminal writes the developer's. Name the locale of the deck's
  words once (`"en-US"` for a deck labelled in English) and use it for
  every date.
- **Short enough to fit.** A label is one line (a `Ring`'s takes a second
  only after a `\n`), in the text box above. Prefer the word a person would
  say: `today`, `tomorrow`, a weekday (`Thu`) within the week, else the month
  and day (`Nov 9`). Add the time (`5 PM`) only when the design asks for it,
  the year only when it is not this year, and never seconds.

From [`src/keys/cascade.tsx`](../../examples/src/keys/cascade.tsx):

```tsx
/** The deck's words are English, so its dates are too: the locale is named, never the default. */
const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "short" });
const MONTH_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

/** When a task is due, in a label's width, against the deck's clock: today, tomorrow, a weekday this week, else the date. */
const dueLabel = (due: Date | undefined, now: Date): string => {
  if (due === undefined) return "no date";
  if (within(due, days(now))) return "today";
  if (within(due, days(now, 1))) return "tomorrow";
  if (within(due, days(now, 2, 6))) return WEEKDAY.format(due);
  return MONTH_DAY.format(due);
};
```

## Motion is declared

An animation is a node in the tree, `animate` (`Animate` builds it), around
the nodes it moves. It declares:

- **what moves:** `rotate`, `translate`, `scale` or `opacity`, each between
  two ends. A clip is a static `clipPath` on any element.
- **when:** a `start`, and a `duration` for a one-shot or a `period` for one
  that runs there and back, with an optional `dwell` in milliseconds at
  each end of a period. Then an `easing`.
- **phase:** taken from the deck's clock, never from when the key was first
  drawn. Two keys breathing at one period breathe together. A periodic
  animation with no `start` runs from the clock's zero. A one-shot with no
  `start` never starts.

The dwell is part of the period, not added to it: each way travels for
`(period − 2 × dwell) / 2`. For example, `period={2000}` with `dwell={500}`
travels for 500 ms each way. A dwell of half the period or more leaves no
travel, only a jump between the ends.

The `start` snaps to the beat unless it is `exact(...)`. Nesting animations
is nesting nodes. A key does not tick its own animation and does not read
`now` to move. It declares the motion, and the deck draws it on the frame
tick while it moves. `Breathe` and `Ring`'s `breathe` are built on this.

A picture that must change at a moment, such as a toast that leaves after
3 s, reads `now` in `read` and draws the motion from the moment it computes.
Reading `now` is what makes the control drawn again each beat:

From [`src/keys/toast.tsx`](../../examples/src/keys/toast.tsx):

```tsx
export const toast = stripLayer({
  read: (view) => ({ latest: view.data(notifications).value?.at(-1), dismissedUpTo: view.state(dismissed), now: view.now }),
  show: ({ latest, dismissedUpTo, now }) => {
    if (latest === undefined || latest.seq <= dismissedUpTo) return null;
    const { background, stays } = LEVELS[latest.level];
    const leaves = stays ? undefined : new Date(latest.at.getTime() + SHOW_MS);
    if (leaves !== undefined && now.getTime() >= leaves.getTime() + SLIDE_MS) return null;
    return (
      <Animate translate={[[0, 0], [0, 100]]} start={leaves} duration={SLIDE_MS} easing="in">
        <rect width={1200} height={100} fill={background} />
        <text x={24} y={42} fontSize={30} fontWeight="bold" fill="#ffffff">
          {cutLine(latest.title, { width: 1200 - 2 * 24, fontSize: 30 })}
        </text>
        <text x={24} y={80} fontSize={24} fontWeight="bold" fill="#ffffff">
          {cutLine(latest.message, { width: 1200 - 2 * 24, fontSize: 24 })}
        </text>
      </Animate>
    );
  },
  tap: ({ latest }) => latest && dismissed.upTo(latest.seq),
});
```

## The deck style, by role

A deck has a style only when it has a reason (`arc`, "The starter and the
style"): a look that changes the whole deck, or a second control to restyle
with the first. Without one, a key draws its own picture and names no role.

The deck's look, by time of day or by a mode, is not written in any key. A
key names its role, and the style restyles every finished picture by its
role:

- `defineRoles(...)` gives typed roles, so a misspelt role does not
  compile.
- A key, dial or strip layer sets `role: roles.omnifocus`.
- `defineStyle(roles, { look, key, strip })` computes `look` once a frame
  from the view.
- `key(tree, role, look)` returns the tree to draw, or `null` for blank.
  `strip` does the same for the strip.
- The style sees only the finished tree, never a key's props, so it couples
  to no key's prop names. It changes a tree with `recolor` (every paint but
  black and `none`), `recolorWhite` (white paint only), `recolorWhiteText`
  (white text only, so a style can warm a key's text and keep the white of its
  shapes: `recolorWhiteText(tree, "#ffd9a0")`) and `dim` (a share of the
  opacity).
- The style is itself a table by look and role.

From [`src/style.ts`](../../examples/src/style.ts):

```ts
/**
 * The deck's look by time of day, as a table by look and role. Day: every
 * control as drawn. Night (22:00 to 08:00, or Night mode on): the OmniFocus
 * keys at half, the focus timer and the Night key as drawn, every other key
 * blank, and the strip in dim red. The look is worked out once a frame.
 */
import { defineStyle, dim, recolor, type Node } from "@liquideck/core";
import { roles } from "./roles.js";
import { night } from "./state/night.js";

type Look = "day" | "night";
type RoleName = keyof typeof roles;
type Restyle = (tree: Node) => Node | null;

const keep: Restyle = (tree) => tree;

/** Each look: what each named role becomes, what every other control becomes, and what the strip becomes. */
const LOOKS: Readonly<Record<Look, { readonly roles: Partial<Record<RoleName, Restyle>>; readonly other: Restyle; readonly strip: Restyle }>> = {
  day: { roles: {}, other: keep, strip: keep },
  night: {
    roles: { omnifocus: (tree) => dim(tree, 0.5), focus: keep, night: keep },
    other: () => null,
    strip: (tree) => recolor(tree, "#a00000"),
  },
};

const lookAt = (now: Date, nightMode: boolean): Look => (nightMode || now.getHours() >= 22 || now.getHours() < 8 ? "night" : "day");

export const style = defineStyle(roles, {
  look: (view) => LOOKS[lookAt(view.now, view.state(night).on)],
  key: (tree, role, look) => ((role === undefined ? undefined : look.roles[role]) ?? look.other)(tree),
  strip: (tree, _role, look) => look.strip(tree),
});
```

From [`src/roles.ts`](../../examples/src/roles.ts):

```ts
/**
 * What the deck's style calls each kind of control. A key names its role
 * as `roles.omnifocus`, so a misspelt role does not compile.
 */
import { defineRoles } from "@liquideck/core";

export const roles = defineRoles("omnifocus", "focus", "night", "page");
```

A test reads what a key shows after the style, so a test of the night look
expects each key's own tree, restyled as the table says:

From [`test/night.test.tsx`](../../examples/test/night.test.tsx):

```tsx
/**
 * The night look, as the design says: from 22:00 the OmniFocus keys are at
 * half, the focus timer and the Night key are as drawn, and every other key
 * is blank. The expected trees are the keys' own, restyled as the style
 * table says.
 */
import { Icon, Ring, dim } from "@liquideck/core";
import { serving, startDeck } from "@liquideck/testing";
import { describe, expect, it } from "vitest";
import deck from "../src/deck.js";
import { omnifocus } from "../src/sources/omnifocus.js";
import { LISTS } from "./data.js";

describe("the night look", () => {
  it("dims the rings, keeps the Night key, and blanks the page key after 22:00", async () => {
    const live = await startDeck(deck, { at: "2026-11-02T22:30", data: [serving(omnifocus, LISTS)] });
    expect(live.key(0, 0).shows).toEqual(dim(<Ring color="#ff3b30" text="2" label="past due" glow={1} breathe={1200} />, 0.5));
    expect(live.key(0, 4).shows).toEqual(<Icon name="moon" color="#5e5ce6" glow={0} label="night" />);
    expect(live.key(3, 8).shows).toBeNull();
  });
});
```
