# App icons on keys

**Proposal, 2026-11-12; design only.** [The 032 delivery misses](delivery-misses-032.md#7-app-icons)
found that a launcher key cannot show the app it opens: the drawing tree has no
image, and nothing reads an installed app's icon. That research proposed "a
part that draws an installed app's own icon, given its bundle id", sized it as
large, and asked for a design pass first. This document is that pass. It
weighs leaving the gap open, a deck that brings its own image, and an icon the
plugin reads from the Mac by bundle id. Nothing here is accepted. The proposed
API is collected in [its own section](#4-proposed-public-api) and goes to API
review before implementation.

The short answer:

- **Add it, narrowly: an app icon, not an image.** The tree gains one
  framework node, `appIcon`, which names an app by bundle id and holds no
  pixels. The tree stays small, a value, and free of a raster escape hatch.
  A general image node, and a deck bringing its own image files, are not
  recommended now.
- **The pixels come from the host, not from the world.** The surface that
  mounts the deck passes an `AppIcons` reader beside the world. The plugin's
  reader asks macOS through `NSWorkspace`, by bundle id, in one
  `/usr/bin/osascript -l JavaScript` process. It reads no file of its own
  choosing, and nothing of the Stream Deck app's.
- **Off the device, a stand-in.** The test deck holds the node, and
  `projectTree` reports the app it names. The simulator, `keySvg` and an app
  that is not installed draw the node's stand-in, which a deck may give and
  which defaults to a plain tile.
- **Small images, counted by size.** Icons are drawn at 64 × 64 px, kept for
  the plugin's life in the shell, and charged against the image budget by
  their size. The cost per byte is an estimate until a device check confirms
  it.
- **One unknown gates the work.** The Stream Deck app's SVG renderer is not
  documented to draw an `<image>` element. One key on the device settles it.
  If it does not, the recommendation becomes "leave the gap open".

## Evidence

| Evidence | Location |
| --- | --- |
| The miss and its cause | `docs/research/delivery-misses-032.md`, G18-06 and proposal 7 |
| What the deck was asked | `scenarios/whole-deck/ask.md:16-17` ("app icons on the launchers"), `:49-50` (the name in its colour where an icon cannot be shown), `:340-344` (the launchers' bundle ids) |
| The drawing subset | `packages/core/src/draw/tree.ts:1-18` (module comment: "There is no canvas escape hatch"), `:71-114` (`Intrinsics`), `:181` (`Node`) |
| The serialiser | `packages/core/src/draw/svg.ts:106-115` (`markup`), `:150-153` (`keySvg`), `:164-169` (`stripSliceSvg`), `:180-184` (`svgDataUrl`) |
| The projection | `packages/core/src/draw/projection.ts:50-72` (`TreeProjection`), `:118-147` (`projectTree`); `packages/core/src/draw/texts.ts:31-50` |
| Restyles | `packages/core/src/draw/restyle.ts:57-69` (`repaint`), `:150-157` (`dim`, `OPAQUE_TAGS`) |
| The frame path | `packages/core/src/runtime.ts:72-117` (`MountOptions`), `:402` (`MOVING_PER_FRAME`), `:1607-1616` (`drawEverything`), `:1627-1661` (`frame`), `:1217` (`replugged`); `packages/stream-deck-app/src/surface.ts:48`, `:181-186` (`hostDeck` mounting); `packages/plugin/src/live/deck-worker.ts:39-45`; `packages/plugin/src/live/transmission.ts:14-19`; `packages/plugin/src/elgato.ts:194-213` |
| The image budget | `packages/core/src/surface.ts:24-44` (`IMAGES_PER_SECOND`); `findings/08-device-checks.md`, check 2 |
| The emulated app and the simulator | `packages/stream-deck-app/src/emulator.ts:412-416`, `:528-537`; `packages/simulator/src/deck-viewer.ts:334-339`, `:386`; `packages/simulator/src/page/main.ts:25` |
| What the plugin's process can reach | `findings/04-install-path.md` ("Runtime environment is minimal": `PATH=/usr/bin:/bin:/usr/sbin:/sbin`) |
| What the app takes as an image | `docs/research/elgato-hardware-and-prior-art.md:134-148` (`setImage` formats; precedence of user-set images) |
| How macOS exposes an app's icon | Apple's public documentation, listed under [Sources](#sources) |

Code locations are at `main` `d628d2a`. No installed app, bundle or icon cache
was read to write this document, and no code was run.

## 1. The problem

The ask wants each app's own look on the launchers (`ask.md:16-17`). Where an
icon can't be shown, it allows the app's name in its colour (`:49-50`). The
032 deck drew the fallback on all nine launchers, and the checklist graded the
icon as a separate item, so G18-06 was graded _changed_.

The deck had no other path:

- **The tree has no raster image.** Its elements are shapes, text, groups,
  gradients and clip paths (`tree.ts:71-114`). The module comment says that
  there is no canvas escape hatch (`tree.ts:8-9`), and `draw-a-key` teaches the
  same.
- **A deck can't read an icon.** A deck reaches outside itself only through
  runs, fetches and feed connections (`world.ts:1-20`). Data a fetch returns
  is checked against a shape of plain values, and no part could draw image
  bytes anyway.
- **Drawing an icon as paths is a copy.** The grading noted that paths could
  draw an icon. That means redrawing nine vendors' artwork by hand. The copy
  goes stale when the vendor changes its icon, and it does not follow the
  icon's light, dark or tinted look.

A launcher is among the most common keys a Stream Deck user makes, and the
Stream Deck app's own "open an app" key shows the app's icon. Without icons,
a LiquiDeck deck looks plainer than a stock profile on exactly those keys.

## 2. The options

| | Option | What a deck writes | What it costs | What it buys |
| --- | --- | --- | --- | --- |
| A | **Leave the gap open** | The name in its colour, as now | Nothing | Nothing. G18-06 stays a miss for every deck asked for icons |
| B | **The deck brings its own image** | A PNG or SVG file in the project, drawn by a general `image` node | A general image node with bytes or a project-relative reference; the bundler and packer carrying assets (`build-deck.ts`, `pack-deck.ts`); the simulator serving them; budget by size | Any picture: an app icon, a logo, a photo |
| C | **An app icon by bundle id, read by the host** | `<AppIcon app="com.mitchellh.ghostty" label="Ghostty" />` | One framework node; a host reader in the plugin; a stand-in off the device; budget by size | The app's own current icon, nothing else |
| D | **Paths drawn by hand** | Shapes copied from each vendor's icon | Nothing in the framework | A stale copy of someone else's artwork |
| E | **An image in the generated profile** | Nothing; the packer puts the icon on the key's state | The packer reads the icon at pack time | Nothing usable. A profile's image outranks `setImage` (`elgato-hardware-and-prior-art.md:143-144`), so the deck could never draw on that key again |

D and E are listed for completeness and rejected. D is today's path, and it
was not an easy one. E takes the key away from the deck.

**B against C.** B is the more general option, and generality is its cost:

- **It is the canvas escape hatch.** Once a deck can put any raster on a key,
  "draw it as shapes" stops being the teaching, and shapes are what restyles,
  the projection and the budget understand. A photo can't be recoloured by a
  look, has no words to project, and costs tens of kilobytes every frame it
  moves.
- **It needs an asset pipeline.** The deck is bundled by esbuild in the
  plugin (`build-deck.ts`) and served by Vite in the simulator. An image file
  would need a loader in both, and a place in the packed plugin.
- **It doesn't solve the app icon well.** To bring Ghostty's icon, the deck
  author first copies it out of the installed app, into their own repository.
  That is a vendor's artwork committed to the user's dotfiles. It goes stale
  when the app updates, and it can't follow the system's icon look.

C answers only the asked question, and answers it with the app's real, current
icon. It also keeps B possible later: an image a source returns, such as album
art, is the likely next request
([question 7](#5-open-questions)), and it would share
C's serialiser path and budget rule.

## 3. Recommendation

**Option C**, built narrowly, after one device check. The check: does the
Stream Deck app draw an SVG `<image>` whose `href` is a `data:image/png`
URL? Elgato documents SVG as a `setImage` format, but not which SVG elements
its renderer draws (`elgato-hardware-and-prior-art.md:134-138`, `:206`). If
the check fails, the app can still take a whole key as a PNG, but the plugin
has no rasteriser to compose a label over one. The honest answer then is
option A: say so in `draw-a-key` and keep the name-in-colour fallback.

C recovers one checklist item in 032's evidence. Its size is the reason it
comes after the four small proposals in the delivery-misses list. The design
below keeps it as small as the feature allows.

### 3.1 Does an image node belong in the drawing tree?

**Not a general one.** The tree's promise is that it is a small value, built
from shapes, that a style can restyle and a test can project. A node that
carries pixels breaks all three. A node that carries a URL or a file path
adds a fetch to drawing.

**One framework node does belong**, in the way `animate` does: a node that
the tree describes and the serialiser resolves. `animate` says "this moves"
and the serialiser evaluates it at a moment (`svg.ts:106-109`). `appIcon` says
"the icon of this app goes here" and the serialiser draws whatever the host
gave for that app, or the node's stand-in. The node holds a bundle id, a box
and, as children, its stand-in. A tree with icons still compares by value,
and a test still reads it.

### 3.2 What it costs along the drawing path

Each line count below is an estimate made by reading the code, not by writing
it.

| Where | What changes | Estimate |
| --- | --- | --- |
| **The tree** (`tree.ts:181`) | `Node` becomes `ElementNode \| AnimateNode \| AppIconNode`. `AppIconNode` is `{ type: "appIcon", app, x, y, size, children? }`, with TSDoc. `flattenChildren` and JSX need nothing: like `animate`, the node is made by a part, not by an intrinsic tag | ~30 lines |
| **The serialiser** (`svg.ts:106-115`) | `markup` gains an `appIcon` branch and takes an icon lookup beside `box` and `now`. With an icon, it writes `<image x y width height href="data:image/png;base64,…"/>`. Without one, it writes the node's children, which is the stand-in. `keySvg` and `stripSliceSvg` keep their signatures and draw the stand-in. Only the runtime passes a lookup, which stays internal | ~25 lines |
| **The rasteriser** | LiquiDeck has none. The Stream Deck app rasterises each key's SVG (`elgato.ts:194-201`), and the simulator's browser rasterises it as a CSS background (`deck-viewer.ts:338`). The app's support for `<image>` is the gating unknown above. A browser draws an SVG image's `data:` `href` but not an external one, so the PNG has to be inlined, which it is. The cost on the app is the bigger image (§3.5) | 0 lines; one device check |
| **The frame cache** (`runtime.ts:1647`) | A still tree is serialised once and its image reused while the tree is the same object. An icon that arrives after mount must redraw the trees that name it, so the cache also checks the version of the icon table it drew with | ~10 lines |
| **Asking for icons** (`runtime.ts:1607-1616`) | `drawEverything` already draws every control of every page at mount. It collects every `appIcon`'s bundle id and asks the host for each one once. A bundle id first seen later, in a tree drawn after a data change, is asked for then. Missing ones are asked again on `replugged` (`runtime.ts:1217`) | ~30 lines |
| **The budget** (`runtime.ts:402`, `transmission.ts:19`, `emulator.ts:412-413`) | Images are counted, not weighed. An image holding an icon counts as more than one (§3.5) in the runtime's moving count, the shell's transmission pacing and the emulated app's queue | ~30 lines across three packages |
| **The projection** (`projection.ts:50-147`) | `TreeProjection` gains `apps`: the bundle ids drawn, in drawing order. `texts` and `color` skip an `appIcon`'s stand-in, because they describe the key as the device shows it with the app installed. `textsOf` (`texts.ts:31-50`) skips the stand-in the same way | ~10 lines |
| **Restyles** (`restyle.ts`) | Nothing to write. `recolor`, `recolorWhite` and `recolorWhiteText` repaint paint attributes, and the node has none, so the icon keeps the app's colours. `repaint` walks into the stand-in, so a look's colours reach it. `dim` wraps any tag not in `OPAQUE_TAGS` in a `g` with the opacity (`restyle.ts:151`), so a dimmed icon dims. Their TSDoc says so | TSDoc only |
| **Motion** (`motion.ts:74-78`) | Nothing. An icon inside an `animate` moves with it | 0 |
| **The part** (`parts.ts`, beside `Icon` at `:267-293`) | `AppIcon({ app, label?, standIn? })`, laid out as `Icon` lays out its glyph and label | ~40 lines |
| **Mounting** (`runtime.ts:72`, `surface.ts:48`, `:181-186`) | `MountOptions` and `HostOptions` gain `appIcons`, which `hostDeck` passes through | ~15 lines |
| **The plugin** | The reader (§3.3), and the shell's cache of icons with a worker request for them (§3.5). The worker protocol is internal, and `PROTOCOL` (`live-folder.ts:21`) goes up | ~150 lines |
| **Tests** | Unit tests for the node through the serialiser, projection and restyles; the runtime asking once and redrawing on arrival; the reader's parsing with a stubbed process; the shell's cache across a push; the emulated app's size-aware queue | ~350 lines |
| **Deck-kit** | `draw-a-key` gains `AppIcon` beside `Icon`; the launcher example uses it | one section |

In total that is about 350 source lines and 350 test lines, across core,
stream-deck-app, the plugin and the simulator, plus API review. That is the
"large" proposal 7 predicted, but every piece is a known kind of change. The
only new idea is the host reader.

### 3.3 How the plugin reads an app's icon

macOS gives one public path from a bundle id to the icon the Dock and Finder
show:

1. `NSWorkspace.urlForApplication(withBundleIdentifier:)` asks Launch
   Services for the app's URL, or `nil` when no app with that bundle id is
   installed.
2. `NSWorkspace.icon(forFile:)` returns that app's icon as an `NSImage`.
3. The image is drawn into a 64 × 64 px bitmap, and the bitmap is written as
   PNG (`NSBitmapImageRep`, `representation(using: .png, …)`).

The alternative is to find the bundle, read `CFBundleIconFile` from its
`Info.plist`, and convert that `.icns` with `sips` or `iconutil`. It reads a
file the framework chose by hand. Worse, it is wrong for current apps. Since
macOS 10.13, `CFBundleIconName` names an icon in the bundle's compiled asset
catalog, and `CFBundleIconFile` is only the fallback. Apps built with Xcode 26
and Icon Composer may carry their icon only in the asset catalog, which has
no public reader. `NSWorkspace` is the one path that sees what the system
sees, and it does no file reading of ours.

**How Node reaches `NSWorkspace`.** The plugin runs on the Stream Deck app's
bundled Node, with `PATH=/usr/bin:/bin:/usr/sbin:/sbin`
(`findings/04-install-path.md`). Three ways were weighed:

| Way | For | Against |
| --- | --- | --- |
| **`/usr/bin/osascript -l JavaScript`, with the Objective-C bridge** | Ships with macOS, so there is nothing to build, sign or bundle. One process can answer every bundle id the deck names | A process start per batch (a few hundred ms, an estimate). JavaScript for Automation is old and changes slowly |
| A Swift helper shipped in the plugin | Fast; typed | A universal binary in the packed plugin, built on macOS only, and signed so Gatekeeper lets a downloaded plugin run it. The build and CI gain a toolchain |
| A native Node addon | In-process | It must match the app's bundled Node, which changes with app updates (`findings/04-install-path.md`), plus all of the helper's signing cost |

**Recommended: `osascript -l JavaScript`.** The script is a fixed file in the
plugin. It takes the bundle ids as arguments, never spliced into its text, and
it prints one JSON line per bundle id: `{ app, png }` with the PNG as base64,
or `{ app, missing: true }`. The script uses AppKit in its own process and
sends no Apple Event to another app, so no Automation permission should be
asked. That expectation needs confirming at implementation, along with the
icon being read from inside the Stream Deck app's child process.

**Nothing of the Stream Deck app's is read.** The app keeps its own icon
cache and profiles under `~/Library/Application Support/com.elgato.StreamDeck`.
The reader never looks there. Its only input is the bundle ids in the deck's
trees, and its only source is Launch Services.

**Bundle ids are checked before they leave core.** The part and the runtime
refuse a bundle id that is not reverse-DNS characters (letters, digits, `.`,
`-`, 1 to 255 characters), as a drawing refusal reported at mount. The
reader passes ids as arguments, but the check also gives a deck author a
clear error for a typo like a space.

### 3.4 What the test deck and the simulator show

| Where | Shows | Why |
| --- | --- | --- |
| The device | The app's icon, or the stand-in while it loads, when the app is missing, or when it couldn't be read | §3.3, §3.6 |
| **The test deck** | The tree, with the `appIcon` node in it. `projectTree(key.shows)` gives `apps: ["com.mitchellh.ghostty"]`, the label in `texts`, and no stand-in words | A test asserts that the key shows Ghostty's icon. Which pixels that is belongs to the Mac, not the deck |
| `keySvg`, the preview | The stand-in | It is pure and has no host (`svg.ts:132-153`) |
| **The simulator** | The stand-in | See below |

**The simulator shows the stand-in.** It runs the deck in the browser
(`page/main.ts:25`). Its dev server runs on the same Mac and could read real
icons through the plugin's reader, so the choice is open
([question 4](#5-open-questions)). The recommendation is
the stand-in, for three reasons:

- One picture everywhere off the device, so a preview screenshot is the same
  on every machine and in CI.
- Reading apps happens in one place, the plugin.
- The reader would move into a package both the plugin and the simulator
  depend on, for a preview that the device itself shows a moment later.

**The stand-in.** `AppIcon` draws, by default, a rounded tile in the icon's
box: white at a third of full opacity, with corners at about a fifth of its
side, the shape of a macOS app icon. With a label beneath, the key still says
which app it opens. A deck that wants the ask's fallback passes its own:
`standIn={<rect … fill="#5e5ce6" />}`, or the name in the app's colour. The
stand-in is drawn in the key's coordinates, so it may cover the whole key.

### 3.5 Caching, size and the frame budget

**Where icons are kept.** In the shell, in memory, by bundle id. The shell
outlives each deck build's worker (`shell.ts:1-14`), so a push reuses icons
already read, and only the plugin's start pays for reading them. The worker
asks the shell. The shell asks the reader for the ids it doesn't hold, in one
batch. There is no disk cache. A file would need a location, and it would
need invalidating when an app's update changes its icon. Reading is cheap
enough at the plugin's start that neither is worth it. An app updated while
the plugin runs keeps its old icon until the plugin restarts.

**The size.** One size, 64 × 64 px. A key image is 144 × 144 in the tree's
box, and the + XL shows it at 112 × 112 device px. `Icon` gives its glyph
0.44 to 0.5 of the key (`parts.ts:276`), about 49 to 56 device px, so 64 px is
already more than the device draws. A larger icon only makes every image that
carries it heavier. The serialiser scales it to the node's `size`.

**The weight of an image.** Every figure here is an estimate. The device check
measured the app's queue at about 1,303 images/s for 370-byte SVGs and about
600 to 636 images/s for 1.4 KB SVGs (`findings/08-device-checks.md`). That is
about 0.9 ms per extra kilobyte, if the cost is linear in size. Nothing larger
was measured. A 64 px app icon as PNG is about 4 to 8 KB, by typical icon
compression. Inlined as base64 it is about 5 to 11 KB of SVG, and
`svgDataUrl` encodes the whole SVG as base64 again (`svg.ts:180-184`), so the
`setImage` string is about 1.8 times the PNG.

| Case | Images | Estimated queue time | Today's equivalent |
| --- | --- | --- | --- |
| One icon key, still | 1 | 5 to 10 ms | ~3 to 6 realistic images |
| 032's nine launchers on a page flip | 9 | 45 to 90 ms | a short burst, under one beat at the high end |
| A page of 36 icon keys | 36 | 0.2 to 0.35 s | a visible lag on that page's flip |
| One icon key moving at 16 fps | 16/s | 80 to 160 ms per second | ~45 to 85 of the 540 images/s budget |

Still icons are cheap: each is sent when its page shows, then not again until
its tree changes (`runtime.ts:1647-1657`). A moving one is not. Today the
runtime's moving cap counts controls (`MOVING_PER_FRAME`, `runtime.ts:402`),
the shell paces images at one per 1/540 s (`transmission.ts:19`), and the
emulated app charges every image 1/540 s (`emulator.ts:412-413`). All three
would let 33 moving icon keys through as if they were light images.

**Proposed rule:** an image holding app icons is weighed as
`ceil(bytes / 1.5 KB)` images, where `bytes` is the size of its SVG
document, wherever images are counted. That is the runtime's moving count,
the shell's pacing and the emulated app's queue, so
the simulator's over-budget banner and the emulator's violations catch a deck
that animates many icons. The 1.5 KB unit is the device check's realistic
image. The same device check that confirms `<image>` should send a still and a
moving icon key and time the queue, so that the unit is measured rather than
assumed. Until then, it is the estimate above.

**A cap per icon.** A PNG over 32 KB is refused by the reader and the stand-in
is drawn. At 64 px that should never happen; the cap keeps an odd icon from
weighing as twenty images.

### 3.6 An app that isn't installed

- `urlForApplication(withBundleIdentifier:)` returns `nil`. The reader
  reports the app missing, and the key draws its stand-in.
- The plugin logs it once per bundle id:
  `com.example.app: no app with this bundle id is installed; its icon shows its stand-in`.
- Missing and unreadable apps are asked for again at each replug and at each
  push (a new mount). Installing the app and replugging, or pushing, shows the
  icon. Icons already read are not asked for again.
- If the reader fails as a whole (the process can't start, its output can't
  be parsed), every icon draws its stand-in. The failure is logged once per
  reason, and the reader is tried again at the next replug. Drawing never
  waits on it.
- An app removed while the plugin runs keeps its icon until the plugin
  restarts. Its launcher's action fails on its own terms, through the deck's
  run.

The test deck and the simulator never see "missing": they always show the
node, or its stand-in. A deck tests its stand-in by projecting it directly,
`projectTree(myStandIn)`, since it is an ordinary tree.

**A flash of stand-in at the plugin's start.** The first frame is drawn before
the reader answers, so every icon key shows its stand-in for a few hundred
milliseconds once per plugin start, as estimated above. Pushes don't flash,
since the shell holds the icons. Holding back the first frame until icons
arrive would delay every key for the sake of a few
([question 6](#5-open-questions)).

## 4. Proposed public API

**Proposed, not accepted.** These are signatures and doc wording for API
review. There are no aliases and no second spelling.

### `@liquideck/core`

```ts
/**
 * An installed app's own icon, by bundle id: the icon the Dock and Finder
 * show. The node names the app and holds no pixels. The host the deck is
 * mounted on draws the icon: the plugin reads it from the Mac. Where there
 * is no icon (in the simulator, in a preview, while it loads, or when no app
 * with the bundle id is installed), its children are drawn instead, as its
 * stand-in, in the coordinates of the box the key draws into.
 *
 * An icon keeps the app's colours: `recolor` and the other restyles repaint
 * only its stand-in. `dim` dims it. An image that holds an icon is heavier
 * than one of shapes, and counts as more than one image against the deck's
 * image budget.
 *
 * @public
 */
export interface AppIconNode {
  /** Tells an app icon from an element and an animation. */
  readonly type: "appIcon";
  /** The app's bundle id, such as `com.mitchellh.ghostty`: letters, digits, `.` and `-`, 1 to 255 characters. */
  readonly app: string;
  /** The left of the icon's square, in device pixels. */
  readonly x: number;
  /** The top of the icon's square, in device pixels. */
  readonly y: number;
  /** The side of the icon's square, in device pixels. */
  readonly size: number;
  /** The stand-in, drawn where there is no icon. Left out, nothing is drawn there. */
  readonly children?: readonly Child[];
}

/** One drawn node: an SVG element of the subset, an animation around nodes, or an app's icon. */
export type Node = ElementNode | AnimateNode | AppIconNode;

/**
 * An installed app's icon on a key, with a label beneath, laid out as
 * {@link Icon} lays out its glyph. Off the device it shows its stand-in:
 * by default a plain rounded tile, the shape of a macOS app icon.
 *
 * @example
 * ```tsx
 * <AppIcon app="com.mitchellh.ghostty" label="Ghostty" />
 * ```
 *
 * @param props - The app's bundle id, a label, and a stand-in to draw where
 * there is no icon, in the key's coordinates.
 * @returns The key's tree.
 * @throws RangeError for a malformed bundle id.
 *
 * @public
 */
export function AppIcon(props: {
  readonly app: string;
  readonly label?: string | undefined;
  readonly standIn?: Node | undefined;
}): Node;
```

`TreeProjection` gains:

```ts
  /**
   * The bundle ids of the app icons drawn, in drawing order; empty when
   * there are none. `texts` and `color` describe the picture with each icon
   * drawn, so a stand-in's words and colours are not in them; project a
   * stand-in on its own to test it.
   */
  readonly apps: readonly string[];
```

`MountOptions` gains:

```ts
  /**
   * Where app icons come from: the plugin reads them from the Mac. Left
   * out, every app icon draws its stand-in, as in the simulator and the
   * test deck.
   */
  readonly appIcons?: AppIcons;

/**
 * Installed apps' icons, as the host the deck is mounted on draws them.
 * The deck asks for each bundle id its trees name, once, and again at a
 * replug for any it did not get.
 *
 * @public
 */
export interface AppIcons {
  /**
   * The icon of the app with this bundle id, as a PNG data URL, or
   * `undefined` when no such app is installed. Rejects when it could not
   * be read. The deck then draws the stand-in, logs the reason once, and
   * asks again at the next replug.
   */
  icon(app: string): Promise<`data:image/png;base64,${string}` | undefined>;
}
```

**Why not `World`.** The world is where runs, fetches and connections go, and
a test controls all three through the recording world (`world.ts:1-20`). An
icon is none of these. It is not data a key reads, and it is not an effect.
It is drawing material that belongs to the host, as the font stack belongs to
whatever renders the text. Putting it on `World` would make every recording
world, and every world a deck author writes for a preview, answer for icons.
It would also make future world-wide behaviour, such as logging a fetch's
failure or running behind a secret store, wrongly apply to it.

`keySvg` keeps its signature and draws stand-ins.

### `@liquideck/stream-deck-app`

`HostOptions` gains the same `appIcons`, passed to `mountDeck`.

### `@liquideck/testing`

No new member. `projectTree` reports `apps`. `startDeck` mounts with no
`appIcons`, and nothing in a test depends on the Mac.

### `@liquideck/plugin` and `@liquideck/simulator`

No public API. The plugin's worker passes an `AppIcons` that asks the shell.
The shell holds the icons and runs the reader. `PROTOCOL` goes up, so an
installed shell must be reinstalled. The simulator passes none.

### Elsewhere, when it lands

- **`tree.ts`'s module comment**: the subset gains "an installed app's icon,
  which the host draws", and keeps "There is no canvas escape hatch".
- **Deck-kit `draw-a-key`**: `AppIcon` in the parts list, with the launcher
  as its example. A line says the icon keeps the app's colours under any look,
  and that what it shows off the device is its stand-in.

## 5. Open questions

1. **Gate on the device check?** Implementation waits for one device check
   that sends a key with an `<image>` holding a PNG data URL, with and without
   a label, still and moving, and times the queue. *Recommendation:* yes. It
   is the single fact the whole design rests on, and a short check. It is
   done the next time the deck runs on the device.
2. **App icons only, or a general image?** *Recommendation:* app icons only
   (§2, §3.1). Revisit when a deck asks for an image that is data, such as
   album art (question 7).
3. **The reader: `osascript -l JavaScript`?** *Recommendation:* yes, for the
   reasons in §3.3. If the process cost or a permission prompt proves a
   problem at implementation, a signed Swift helper is the fallback, as its
   own issue.
4. **Real icons in the simulator?** *Recommendation:* no, the stand-in (§3.4).
   Revisit if deck authors find the preview misleading.
5. **64 px, and weighing images by size?** *Recommendation:* 64 px, and weigh
   every image that holds icons by `ceil(bytes / 1.5 KB)` everywhere images
   are counted, with the unit taken from question 1's check (§3.5).
6. **Hold the first frame for icons?** *Recommendation:* no. Accept a stand-in
   for a moment at the plugin's start; pushes don't flash.
7. **Images that are data.** Album art on a music key is the next likely
   request (`deck-kit/integrations/music.md`). It would be a source whose data
   includes image bytes, drawn by a node like this one but carrying a
   reference to a reading rather than a bundle id. *Recommendation:* its
   own issue, not part of this design. Nothing in the design above
   rules it out.
8. **A restyle that drops icons.** A look that must be monochrome, such as a
   dim red night, can't recolour an icon. A `withoutAppIcons(tree)` restyle
   would swap each icon for its stand-in, which the look then recolours.
   *Recommendation:* not now. 032's night look hides the launchers, and a
   deck can draw `AppIcon` or not by its own look today.

## Limits

- **One deck's evidence.** The miss is one checklist item from whole-deck run
  032. How often decks ask for icons is not known beyond that ask.
- **Not built, not run.** Every line count, size and queue time above is an
  estimate from reading the code, the device check's figures and typical
  icon sizes. No icon was read, no image measured and no SVG sent to the app.
- **Two facts are unverified:** that the Stream Deck app's renderer draws an
  SVG `<image>` with a data URL, and that the reader runs in the plugin's
  process without a permission prompt. Question 1 and the implementation
  prove them.
- **macOS 26 icon formats** are described from Apple's documentation and its
  developer forums, not from inspecting any app. The design does not depend
  on them, because `NSWorkspace` resolves whichever format an app uses.
- No hardware, installed app, live Stream Deck app, real account or OmniFocus
  was touched, and no evaluation or model call was made.

## Sources

- [`NSWorkspace.urlForApplication(withBundleIdentifier:)`](https://developer.apple.com/documentation/appkit/nsworkspace/urlforapplication(withbundleidentifier:))
- [`NSWorkspace.icon(forFile:)`](https://developer.apple.com/documentation/appkit/nsworkspace/icon(forfile:))
- [Core Foundation Keys: `CFBundleIconFile`, `CFBundleIconName`](https://developer.apple.com/library/archive/documentation/General/Reference/InfoPlistKeyReference/Articles/CoreFoundationKeys.html)
- [Bundle Structures](https://developer.apple.com/library/archive/documentation/CoreFoundation/Conceptual/CFBundles/BundleTypes/BundleTypes.html)
- [Icon Composer](https://developer.apple.com/icon-composer/) and [Create icons with Icon Composer (WWDC25)](https://developer.apple.com/videos/play/wwdc2025/361/)
- Apple Developer Forums on Icon Composer icons and the asset catalog: [thread 794485](https://developer.apple.com/forums/thread/794485), [thread 801181](https://developer.apple.com/forums/thread/801181)
- `iconutil(1)` and `sips(1)`, the macOS manual pages
