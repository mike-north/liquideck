/**
 * Drawing for one mounted deck. Owns the tracked trees, styling and image
 * caches, and which images a surface needs next. The runtime supplies the
 * live view and layout and decides when to draw.
 */
import { FRAME_MS, earliest } from "./clock.js";
import { controlSpec, type Key, type KeySpec } from "./controls.js";
import { isMoving, nextMotionStart, poseSignature } from "./draw/motion.js";
import { styleFunctions, type StyleFunctions } from "./draw/style.js";
import { keyDocument, sliceDocument, svgDataUrl } from "./draw/svg.js";
import { textsOf } from "./draw/texts.js";
import type { Node } from "./draw/tree.js";
import type { DeviceFacts } from "./device.js";
import { geometryOf, withGeometry, type Geometry } from "./draw/parts.js";
import { type DeckSpec, type DeckControls, type DialNumber } from "./layout.js";
import type { DeckLayout } from "./runtime-layout.js";
import { newDeps, type Deps, type Tracked } from "./runtime-view.js";
import { sameValue } from "./same-value.js";
import { inPhase } from "./state.js";
import { IMAGES_PER_SECOND, controlId, type Control, type ControlImage, type Frame } from "./surface.js";
import type { View } from "./types.js";

/** The live view and clock that drawing reads through the running deck. */
interface DrawingView {
  /** The exact clock for animation and image projection. */
  clock(): number;
  /** The current beat for tracked reads and drawing within the image budget. */
  beat(): number;
  /** The page showing at the time each control is looked up. */
  page(): string;
  /** A view that records the dependencies a drawing callback reads. */
  view(deps: Deps): View;
  /** Whether a tracked read would see the same dependencies now. */
  fresh(read: Tracked): boolean;
}

/** The part of the layout used to find what should draw at each control. */
type DrawingLayout = Pick<DeckLayout, "resolveContainers" | "keyAt" | "dialSpec" | "layerSpec">;

/**
 * What a control shows now.
 *
 * @public
 */
export interface ShownControl {
  /**
   * Its tree after the style, with animations as declared; `null` is blank.
   * A test compares a picture drawn by the parts with the part's own tree,
   * whole, and passes a picture the parts do not draw to
   * {@link projectTree}, which reduces it to a {@link TreeProjection}.
   */
  readonly shows: Node | null;
  /** The words in its tree, in drawing order; empty for a blank control. */
  readonly texts: readonly string[];
}

/**
 * How many controls may move and still be drawn on every frame. Past it the
 * moving trees are drawn on the beat instead. The device check measured the
 * rule: with 36 keys, or 42 controls, moving at 16 frames a second ("over
 * cap → beat") the deck sent 288 and 336 images a second, kept every control
 * moving at about 12 a second, and left no backlog (drain 267 to 302 ms
 * against about 180 to 270 ms for one key). See
 * `findings/08-device-checks.md`, check 2.
 */
const MOVING_PER_FRAME = Math.floor(IMAGES_PER_SECOND / (1000 / FRAME_MS));

/** The six dials, in strip order. */
const DIALS: readonly DialNumber[] = [1, 2, 3, 4, 5, 6];

/** A cached drawing of one control. */
interface Drawing extends Tracked {
  /** What `read` returned, compared by value before `show` is called again. */
  readonly it: unknown;
  /** The tree as `show` declared it, before styling or evaluating motion. */
  readonly tree: Node | null;
  /** The role name the style uses for this result. */
  readonly role: string | undefined;
  /** The tree after the style, for the look it was styled with. */
  styled: { readonly lookVersion: number; readonly tree: Node | null } | undefined;
}

/** The last projected image and the inputs that determine whether it can be reused. */
interface Rendered {
  /** The styled key or dial tree. */
  readonly styled: Node | null;
  /** The separately styled overlay, present only on strip slices. */
  readonly layer: Node | null;
  /** The moment a moving tree was evaluated at, or `undefined` for a still tree. */
  readonly at: number | undefined;
  /** Where a still tree's animations rested at the clock; empty for a moving tree. */
  readonly rest: string;
  readonly image: string;
}

/** The pictures and surface output of one mount. */
export class DeckDrawing {
  /** The authored fields are read from the original spec at the point of use. */
  private readonly spec: Pick<DeckSpec, "pages" | "style">;
  /** The controls permitted by the defined device. */
  private readonly controls: DeckControls;
  /** The device the deck was defined for. */
  private readonly device: DeviceFacts;
  /** Its drawing sizes. */
  private readonly geometry: Geometry;
  /** Resolves container showings and finds what draws at each control. */
  private readonly layout: DrawingLayout;
  /** Reads the running deck's current state and clock. */
  private readonly host: DrawingView;
  /** A key's cached drawing follows its identity across placements. */
  private readonly keyDrawings = new WeakMap<Key, Drawing>();
  /** A dial's drawing belongs to its numbered slice. */
  private readonly dialDrawings = new Map<DialNumber, Drawing>();
  /** The strip layer's drawing is shared by all slices. */
  private layerDrawing: Drawing | undefined;
  /** The most recent look and the dependencies that can stale it. */
  private look: (Tracked & { readonly value: unknown }) | undefined;
  /** Increments when the look changes by value, invalidating styled trees. */
  private lookVersion = 0;
  /** Controls out of view on the device, whose images frames leave out. */
  private readonly hidden = new Set<string>();
  /** Controls that need an image even when it matches their cached one. */
  private readonly resend = new Set<string>();
  /** The latest projected image for each control, including hidden ones. */
  private readonly rendered = new Map<string, Rendered>();

  /**
   * Create the caches without reading the authored deck or invoking callbacks.
   *
   * @param spec - The original deck specification, read as drawing needs it.
   * @param layout - Container resolution and control lookups.
   * @param host - Live view access so reentrant deck callbacks can affect subsequent draws.
   */
  constructor(spec: Pick<DeckSpec, "pages" | "style">, device: DeviceFacts, controls: DeckControls, layout: DrawingLayout, host: DrawingView) {
    this.device = device;
    this.geometry = geometryOf(device);
    this.spec = spec;
    this.controls = controls;
    this.layout = layout;
    this.host = host;
  }

  /** Run a drawing with parts sized for the deck's device. */
  private sized<T>(draw: () => T): T {
    return withGeometry(this.geometry, draw);
  }

  /** Look up the style at the point of use. The authored spec may supply it through an accessor. */
  private get style(): StyleFunctions | undefined {
    return this.spec.style === undefined ? undefined : styleFunctions(this.spec.style);
  }

  /** The style's look for this frame, computed again only when what it read changed, and counted as new only when its value is. */
  private currentLook(): unknown {
    const style = this.style;
    if (style === undefined) return undefined;
    if (this.look !== undefined && this.host.fresh(this.look)) return this.look.value;
    const deps = newDeps();
    const value = this.sized(() => inPhase({ kind: "drawing", what: "the style's look" }, () => style.look(this.host.view(deps))));
    if (this.look === undefined || !sameValue(this.look.value, value)) this.lookVersion += 1;
    this.look = { deps, beat: this.host.beat(), page: this.host.page(), value };
    return value;
  }

  /**
   * Draw a control through its cache: `read` tracked, and `show` and `role`
   * only when what `read` returned differs by value from last time.
   */
  private draw<It>(cached: Drawing | undefined, what: string, read: ((view: View) => It) | undefined, show: (it: It) => Node | null, role: (it: It) => string | undefined): Drawing {
    if (cached !== undefined && this.host.fresh(cached)) return cached;
    const deps = newDeps();
    return this.sized(() => inPhase({ kind: "drawing", what }, () => {
      const it = read === undefined ? (undefined as It) : read(this.host.view(deps));
      const same = cached !== undefined && sameValue(cached.it, it);
      return {
        deps,
        beat: this.host.beat(),
        page: this.host.page(),
        it,
        tree: same ? cached.tree : show(it),
        role: same ? cached.role : role(it),
        styled: same ? cached.styled : undefined,
      };
    }));
  }

  /** A drawing after the style, kept with the drawing for the look it was styled with. */
  private styled(drawing: Drawing, apply: (style: StyleFunctions, tree: Node, role: string | undefined, look: unknown) => Node | null): Node | null {
    const style = this.style;
    const tree = drawing.tree;
    if (tree === null || style === undefined) return tree;
    const look = this.currentLook();
    if (drawing.styled?.lookVersion === this.lookVersion) return drawing.styled.tree;
    const result = this.sized(() => inPhase({ kind: "drawing", what: "the style" }, () => apply(style, tree, drawing.role, look)));
    drawing.styled = { lookVersion: this.lookVersion, tree: result };
    return result;
  }

  /** The tree and its text projection for the mounted deck's inspection methods. */
  private shown(tree: Node | null): ShownControl {
    return { shows: tree, texts: textsOf(tree) };
  }

  /** The styled tree of the key at a cell of a page, or `null` for an empty cell. */
  private keyTree(page: string, row: number, column: number): Node | null {
    this.layout.resolveContainers();
    const found = this.layout.keyAt(page, row, column);
    if (found === undefined) return null;
    const spec: KeySpec<unknown> = controlSpec(found).spec;
    const drawing = this.draw(
      this.keyDrawings.get(found),
      `the key at ${page} ${String(row)},${String(column)}`,
      spec.read?.bind(spec),
      (it) => spec.show(it),
      (it) => (typeof spec.role === "function" ? spec.role(it) : spec.role)?.name,
    );
    this.keyDrawings.set(found, drawing);
    return this.styled(drawing, (style, tree, role, look) => style.key(tree, role, look));
  }

  /** The styled tree of a dial's slice, or `null` for a dial not placed. */
  private dialTree(number: DialNumber): Node | null {
    this.layout.resolveContainers();
    const spec = this.layout.dialSpec(number);
    if (spec === undefined) return null;
    const drawing = this.draw(this.dialDrawings.get(number), `the dial ${String(number)}`, spec.read?.bind(spec), (it) => spec.show(it), () => spec.role?.name);
    this.dialDrawings.set(number, drawing);
    return this.styled(drawing, (style, tree, role, look) => style.strip(tree, role, look));
  }

  /** The styled tree of the strip layer, or `null` while it draws nothing. */
  private layerTree(): Node | null {
    this.layout.resolveContainers();
    const spec = this.layout.layerSpec();
    if (spec === undefined) return null;
    const drawing = this.draw(this.layerDrawing, "the strip layer", spec.read?.bind(spec), (it) => spec.show(it), () => undefined);
    this.layerDrawing = drawing;
    return this.styled(drawing, (style, tree, role, look) => style.strip(tree, role, look));
  }

  /**
   * Draw every control of every page once, so a refusal while drawing is
   * reported when the deck starts, and every source a control reads is
   * known, and fetched, from the start, whichever page it is on.
   */
  drawEverything(): void {
    for (const page of this.spec.pages) {
      for (let row = 0; row < this.device.keys.rows; row += 1) {
        for (let column = 0; column < this.device.keys.columns; column += 1) this.keyTree(page.name, row, column);
      }
    }
    for (const number of DIALS) this.dialTree(number);
    this.layerTree();
  }

  /** Whether the deck draws on the strip at all: a dial placed, or a strip layer. */
  private hasStrip(): boolean {
    return this.controls.strip !== undefined || DIALS.some((number) => this.controls.dials?.[number] !== undefined);
  }

  /** Every control in view, with the trees it is drawn from. */
  private controlsInView(): { readonly control: Control; readonly styled: Node | null; readonly layer: Node | null }[] {
    const controls: { readonly control: Control; readonly styled: Node | null; readonly layer: Node | null }[] = [];
    for (let row = 0; row < this.device.keys.rows; row += 1) {
      for (let column = 0; column < this.device.keys.columns; column += 1) {
        // A previous cell's drawing may have changed the page.
        controls.push({ control: { kind: "key", row, column }, styled: this.keyTree(this.host.page(), row, column), layer: null });
      }
    }
    if (this.hasStrip()) {
      const layer = this.layerTree();
      for (const dial of DIALS) controls.push({ control: { kind: "slice", dial }, styled: this.dialTree(dial), layer });
    }
    return controls;
  }

  /**
   * The frame: every control in view whose image is not the one last given.
   * Each still tree is serialized once; a moving tree at the clock, or on the
   * beat when more trees move than the app takes at the frame rate.
   */
  frame(): Frame {
    const controls = this.controlsInView();
    const now = new Date(this.host.clock());
    const moving = controls.filter(({ styled, layer }) => isMoving(styled, now) || isMoving(layer, now));
    const movingAt = moving.length > MOVING_PER_FRAME ? this.host.beat() : this.host.clock();
    const changed: ControlImage[] = [];
    for (const { control, styled, layer } of controls) {
      const id = controlId(control);
      const last = this.rendered.get(id);
      const moves = isMoving(styled, now) || isMoving(layer, now);
      const at = moves ? movingAt : undefined;
      // A still tree is drawn where motion rests its animations at the clock (a finished
      // one-shot at its second end); it is redrawn when they rest elsewhere than last time.
      const rest = moves ? "" : poseSignature(styled, now) + "|" + poseSignature(layer, now);
      let image: string;
      if (last?.styled === styled && last.layer === layer && last.at === at && last.rest === rest) image = last.image;
      else {
        const moment = new Date(at ?? this.host.clock());
        const svg = control.kind === "key" ? keyDocument(this.geometry, styled, moment) : sliceDocument(this.geometry, { dial: styled, layer, slice: control.dial - 1, now: moment });
        image = svgDataUrl(svg);
        this.rendered.set(id, { styled, layer, at, rest, image });
      }
      if (this.hidden.has(id)) continue;
      if (this.resend.has(id) || last?.image !== image) {
        this.resend.delete(id);
        changed.push({ control, image });
      }
    }
    return { page: this.host.page(), changed, moving: moving.length > 0 };
  }

  /** What the key at this cell of the showing page looks like now. */
  key(row: number, column: number): ShownControl {
    return this.shown(this.keyTree(this.host.page(), row, column));
  }

  /** What this dial draws on its slice, before compositing the strip layer. */
  dial(number: DialNumber): ShownControl {
    return this.shown(this.dialTree(number));
  }

  /** What the strip layer draws over the dials. */
  get stripLayer(): ShownControl {
    return this.shown(this.layerTree());
  }

  /** Whether the styled layer draws a tree and therefore takes touches. */
  layerShows(): boolean {
    return this.layerTree() !== null;
  }

  /** Make this control visible again and send its next image even when it matches the last one. */
  appeared(control: Control): void {
    const id = controlId(control);
    this.hidden.delete(id);
    this.resend.add(id);
  }

  /** Leave this control out of subsequent output until it appears. */
  disappeared(control: Control): void {
    this.hidden.add(controlId(control));
  }

  /** Resend every previously rendered image on replug, subject to visibility. */
  resendRendered(): void {
    for (const id of this.rendered.keys()) this.resend.add(id);
  }

  /**
   * The earliest moment after the exact clock at which an animation in the
   * projected trees starts, leaves a rest or jumps between held ends. This
   * uses the image cache, without asking controls or styles to draw.
   */
  nextAnimationStart(): number | undefined {
    const now = new Date(this.host.clock());
    let next: number | undefined;
    for (const { styled, layer } of this.rendered.values()) {
      next = earliest(next, nextMotionStart(styled, now));
      next = earliest(next, nextMotionStart(layer, now));
    }
    return next;
  }
}
