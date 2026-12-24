/**
 * One mount's layout and checks. Owns the grid, each open container's
 * showing and content, and the action names the deck has claimed. The
 * runtime chooses when to validate, resolve containers and look up controls.
 */
import { doFollowOn, doTarget, effectsOf, type ActionTarget } from "./actions.js";
import { controlSpec, type ContainerSpec, type Dial, type DialSpec, type Key, type Press, type PressEnd, type StripLayerSpec } from "./controls.js";
import type { DeviceFacts } from "./device.js";
import { geometryOf, withGeometry } from "./draw/parts.js";
import { pagePlacements, placementsOf, type DeckSpec, type DeckControls, type DialNumber } from "./layout.js";
import { newDeps, type Deps, type Tracked } from "./runtime-view.js";
import { inPhase, type ContentScope, type StateDefinition } from "./state.js";
import type { Do, View } from "./types.js";

/** The running deck's current view and UI state, used when resolving containers. */
interface LayoutHost {
  /** The page that may show containers now. */
  page(): string;
  /** The revision of the whole view, shared with other event work. */
  revision(): number;
  /** The current deck beat, used to date a finished read. */
  beat(): number;
  /** A view that records what the container reads. */
  view(deps: Deps): View;
  /** Whether a container's previous read still holds. */
  fresh(read: Tracked): boolean;
  /** Discard one UI state value when its showing closes. */
  resetState(definition: StateDefinition): void;
}

/** A container placed on a page, and its showing. */
interface ContainerInstance {
  readonly page: string;
  readonly row: number;
  readonly column: number;
  readonly spec: ContainerSpec<string | number>;
  /** The item that gives this showing its lifetime. */
  item: string | number | undefined;
  /** What its `shows` last read, so it is asked again only when that changed. */
  shown: Tracked | undefined;
  /** The showing's identity and the owner of the state made in its content. */
  scope: ContentScope | undefined;
  /** The keys or the view function returned for this showing. */
  content: readonly Key[] | ((view: View) => readonly Key[]) | undefined;
  /** The keys its content gave for this frame, when content is a function of the view. */
  keys: (Tracked & { readonly value: readonly Key[] }) | undefined;
}

/** A cell's occupant. A container's showing owns the cell even when it lays no key there. */
export interface KeyAt {
  readonly key: Key | undefined;
  /** The opening that owns this cell, stable across content redraws until the showing changes. */
  readonly showing: ContentScope | undefined;
}

/** What is placed at one cell of a page. */
interface Cell {
  readonly key: Key | undefined;
  readonly containers: readonly ContainerInstance[];
}

/** The refusal of one key placed twice whose presses change, or may change, UI state. */
const PRESS_REFUSAL = (first: string, second: string, why: string) =>
  `The key at ${first} is also at ${second}, and ${why}, which the two would share. Call its factory once for each place, or make the state outside and pass it to each.`;

/**
 * The refusal of two different actions with one name. The deck tells actions
 * apart by name (`fired`, `failRun` and its log all do), so two with one name
 * could not be told apart; `first` and `second` say where each is fired.
 */
const ACTION_NAME_REFUSAL = (name: string, first: string, second: string) =>
  `${first.charAt(0).toUpperCase()}${first.slice(1)} fires an action named ${JSON.stringify(name)}, and ${second} fires a different action with that name. The deck tells actions apart by name, in what a test sees fired, in failRun and in its log, so give one of them another name where it is made with defineActions.${
    name === "openUrl" ? " If one of them is the built-in openUrl, name the deck's own action something else, or use the built-in." : ""
  }`;

/** The action the deck first saw fire under a name, and where, so a different action under that name is refused and says who fired the first. */
export interface ClaimedAction {
  readonly target: ActionTarget;
  readonly where: string;
}

/** Whether an effect sends a UI state message. */
const isMessage = (effect: Do) => doTarget(effect).kind === "message";

/** Each effect, then every effect in its follow-on, at any depth: everything a set can come to perform. */
const withFollowOns = (effects: readonly Do[]): readonly Do[] => effects.flatMap((effect) => [effect, ...withFollowOns(doFollowOn(effect))]);

/** The declared effects of a press or ending, including its action follow-ons. */
const valueEffects = (press: Press<unknown> | PressEnd<unknown>): readonly Do[] => (typeof press === "function" ? [] : withFollowOns(effectsOf(press)));

/** Layout and action names for the lifetime of one mounted deck. */
export class DeckLayout {
  /** The authored placements and value presses that mount can inspect. */
  private readonly spec: DeckSpec;
  /** The controls permitted by the defined device. */
  private readonly controls: DeckControls;
  /** The device the deck was defined for. */
  private readonly device: DeviceFacts;
  /** The live view and state used to resolve container showings. */
  private readonly host: LayoutHost;
  /** Names in deck order, also used when a refusal lists the available pages. */
  private readonly pageNames: ReadonlySet<string>;
  /** Placements indexed by page and then by `row,column`. */
  private readonly cells = new Map<string, Map<string, Cell>>();
  /** Containers on each page in placement order. */
  private readonly containers = new Map<string, readonly ContainerInstance[]>();
  /** Where each placed key sits, as `page row,column`, in page order. */
  private readonly places = new Map<Key, string[]>();
  /** The showings whose content-owned state can still be read or changed. */
  private readonly openScopes = new Set<ContentScope>();
  /** The deck revision through which the showing page's containers have resolved. */
  private resolvedAt = -1;
  /** The action each name stands for, and where it was first seen fired. */
  private readonly actionsByName = new Map<string, ClaimedAction>();

  /** Place the controls before the runtime chooses its start page. */
  constructor(spec: DeckSpec, device: DeviceFacts, controls: DeckControls, host: LayoutHost) {
    this.spec = spec;
    this.controls = controls;
    this.device = device;
    this.host = host;
    this.pageNames = this.checkPages();
  }

  /** Whether a showing still owns its content's UI state. */
  hasOpenScope(scope: ContentScope): boolean {
    return this.openScopes.has(scope);
  }

  /** Whether the next beat may change a showing, or change its content while a key owes cleanup. */
  containerReadsClock(watchesContent: boolean): boolean {
    return (this.containers.get(this.host.page()) ?? []).some((instance) => instance.shown?.deps.now === true ||
      (watchesContent && instance.keys?.deps.now === true));
  }

  /** Place every control, refusing what the grid and the pages forbid. */
  private checkPages(): ReadonlySet<string> {
    const names = new Set<string>();
    const device = this.device;
    for (const page of this.spec.pages) {
      if (names.has(page.name)) throw new Error(`Two pages are named ${JSON.stringify(page.name)}. Give each page its own name.`);
      names.add(page.name);
      const cells = new Map<string, { key: Key | undefined; containers: ContainerInstance[] }>();
      const instances: ContainerInstance[] = [];
      const cellAt = (row: number, column: number) => {
        const id = `${String(row)},${String(column)}`;
        let cell = cells.get(id);
        if (cell === undefined) {
          cell = { key: undefined, containers: [] };
          cells.set(id, cell);
        }
        return cell;
      };
      for (const placement of pagePlacements(page)) {
        for (const { row, column, control } of placementsOf(placement)) {
          const where = `${page.name} ${String(row)},${String(column)}`;
          const kind = controlSpec(control);
          const rows = kind.kind === "container" ? kind.spec.area.rows : 1;
          const columnsWide = kind.kind === "container" ? kind.spec.area.columns : 1;
          if (!Number.isInteger(row) || !Number.isInteger(column) || row < 0 || column < 0 || row + rows > device.keys.rows || column + columnsWide > device.keys.columns) {
            throw new Error(
              `The ${kind.kind} at ${where} does not fit on the deck, which has ${String(device.keys.rows)} rows and ${String(device.keys.columns)} columns of keys, numbered from 0.`,
            );
          }
          if (kind.kind === "key") {
            const cell = cellAt(row, column);
            if (cell.key !== undefined) throw new Error(`Two keys are placed at ${where}. Place one key at each place; a container may cover keys.`);
            cell.key = control as Key;
            const placesOfKey = this.places.get(control as Key) ?? [];
            placesOfKey.push(where);
            this.places.set(control as Key, placesOfKey);
          } else if (kind.kind === "container") {
            const instance: ContainerInstance = { page: page.name, row, column, spec: kind.spec, item: undefined, shown: undefined, scope: undefined, content: undefined, keys: undefined };
            for (let down = 0; down < rows; down += 1) {
              for (let across = 0; across < columnsWide; across += 1) {
                const cell = cellAt(row + down, column + across);
                const other = cell.containers[0];
                if (other !== undefined) {
                  throw new Error(`The container at ${where} overlaps the container at ${page.name} ${String(other.row)},${String(other.column)}. Containers may cover keys, not each other.`);
                }
                cell.containers.push(instance);
              }
            }
            instances.push(instance);
          } else {
            throw new Error(`Only keys and containers are placed on a page; the ${kind.kind} at ${where} belongs in defineDeck.`);
          }
        }
      }
      this.cells.set(page.name, cells);
      this.containers.set(page.name, instances);
    }
    return names;
  }

  /**
   * Check that `target`, an action fired at `where`, may stand for its name:
   * a name stands for one action, so a different action under a name already
   * claimed (in the deck or in `pending`) is refused, whereas the same action
   * again is fine. A name not yet claimed is recorded in `pending`. This is the
   * one copy of that rule: `admit` and `checkPresses` both call it.
   */
  claimActionName(target: ActionTarget, where: string, pending: Map<string, ClaimedAction>): void {
    const known = this.actionsByName.get(target.name) ?? pending.get(target.name);
    if (known === undefined) pending.set(target.name, { target, where });
    else if (known.target !== target) throw new Error(ACTION_NAME_REFUSAL(target.name, known.where, where));
  }

  /** Publish names after admission, using its attribution when it differs from the check's. */
  recordActionNames(pending: ReadonlyMap<string, ClaimedAction>, claimedAs?: string): void {
    for (const [name, claim] of pending) this.actionsByName.set(name, claimedAs === undefined ? claim : { ...claim, where: claimedAs });
  }

  /** Refuse a page request from the start, the surface or a set of effects. */
  refuseUnknownPage(name: string, who: string): void {
    if (!this.pageNames.has(name)) {
      throw new Error(`${who} shows the page ${JSON.stringify(name)}, but no page has that name. The pages are ${[...this.pageNames].map((each) => JSON.stringify(each)).join(", ")}.`);
    }
  }

  /**
   * Check follow-ons, at any depth, for what can be decided before the run
   * they wait on has worked: the pages they show, and the action names they
   * fire against the names the deck already fires and those in `seen`. The
   * names are checked, never claimed: a follow-on claims its names only when
   * it is admitted, once its run has worked and after what the run resolved
   * to, so what the run resolves to never loses a name to it.
   *
   * @param followOns - The follow-ons a set or a press holds.
   * @param who - How a refusal names them: "a follow-on in" the set or press.
   * @param seen - Names already met in this check, the set's own included; the follow-ons' names are added to it, so a clash among them is refused too.
   * @throws Error naming the refusal, worded as the follow-on's.
   */
  checkFollowOns(followOns: readonly Do[], who: string, seen: Map<string, ClaimedAction>): void {
    for (const later of withFollowOns(followOns)) {
      const target = doTarget(later);
      if (target.kind === "page") this.refuseUnknownPage(target.page, `${who.charAt(0).toUpperCase()}${who.slice(1)}`);
      else if (target.kind === "action") this.claimActionName(target, who, seen);
    }
  }

  /**
   * What can be decided before anything runs: a value press or ending naming an
   * unknown page, and one key placed twice whose presses could change UI
   * state. A press that is a value is read, the follow-ons of its actions
   * too: it is refused when it, or a follow-on in it, sends a message. Its
   * own pages and action names are checked, and its names claimed; its
   * follow-ons' pages and names are checked, against every value press's
   * names and each other's, but not claimed (see `checkFollowOns`).
   * A press that is a function cannot be read, so a key placed
   * twice may not have one: the refusal is decided here, at mount, never on
   * the device at press time.
   */
  checkPresses(): void {
    // Follow-ons are checked once every value press has claimed its own names, so a follow-on meets them whichever control is read first; their own names are only seen, never claimed (see checkFollowOns).
    const followOns: { readonly effects: readonly Do[]; readonly who: string }[] = [];
    const check = (presses: readonly (Press<unknown> | PressEnd<unknown> | undefined)[], who: string) => {
      for (const press of presses) {
        if (press === undefined || typeof press === "function") continue;
        const effects = effectsOf(press);
        for (const effect of effects) {
          const target = doTarget(effect);
          if (target.kind === "action") this.claimActionName(target, `${who.charAt(0).toLowerCase()}${who.slice(1)}`, this.actionsByName);
          if (target.kind === "page") this.refuseUnknownPage(target.page, who);
        }
        followOns.push({ effects: effects.flatMap((effect) => doFollowOn(effect)), who: `a follow-on in ${who.charAt(0).toLowerCase()}${who.slice(1)}` });
      }
    };
    for (const [placed, where] of this.places) {
      const { spec } = controlSpec(placed);
      const presses = [spec.tap, spec.hold, spec.down, spec.up, spec.end].filter((press) => press !== undefined);
      check(presses, `The key at ${where[0] ?? ""}`);
      const [first, second] = where;
      if (first === undefined || second === undefined) continue;
      if (presses.some((press) => valueEffects(press).some(isMessage))) throw new Error(PRESS_REFUSAL(first, second, "its presses change UI state"));
      if (presses.some((press) => typeof press === "function")) {
        throw new Error(PRESS_REFUSAL(first, second, "its presses are functions, so they may change UI state"));
      }
    }
    for (const [number, dialControl] of Object.entries(this.controls.dials ?? {})) {
      const { spec } = controlSpec(dialControl);
      check([spec.press, spec.hold, spec.tap, spec.end], `Dial ${number}`);
    }
    if (this.controls.strip !== undefined) check([controlSpec(this.controls.strip).spec.tap], "The strip layer");
    const seen = new Map<string, ClaimedAction>();
    for (const { effects, who } of followOns) this.checkFollowOns(effects, who, seen);
  }

  /** Open, close or re-key every container on the page showing, once per state of the deck. */
  resolveContainers(): void {
    if (this.resolvedAt === this.host.revision()) return;
    for (const instance of this.containers.get(this.host.page()) ?? []) this.resolveContainer(instance);
    this.resolvedAt = this.host.revision();
  }

  /** Run authored container code with parts sized for the deck's device: a factory can build a picture there. */
  private sized<T>(run: () => T): T {
    return withGeometry(geometryOf(this.device), run);
  }

  /** Keep a showing's scope for the same item, and retire its state when the item changes. */
  private resolveContainer(instance: ContainerInstance): void {
    if (instance.shown !== undefined && this.host.fresh(instance.shown)) return;
    const where = `the container at ${instance.page} ${String(instance.row)},${String(instance.column)}`;
    const deps = newDeps();
    const item = this.sized(() => inPhase({ kind: "drawing", what: where }, () => instance.spec.shows(this.host.view(deps))));
    instance.shown = { deps, beat: this.host.beat(), page: this.host.page() };
    if (item === instance.item) return;
    if (instance.scope !== undefined) {
      this.openScopes.delete(instance.scope);
      for (const definition of instance.scope.made) this.host.resetState(definition);
    }
    instance.item = item;
    instance.scope = undefined;
    instance.content = undefined;
    instance.keys = undefined;
    if (item === undefined) return;
    const scope: ContentScope = { made: [] };
    instance.scope = scope;
    this.openScopes.add(scope);
    instance.content = this.sized(() => inPhase({ kind: "content", scope }, () => instance.spec.content(item)));
  }

  /** The keys a showing container lays over its area, in reading order; content that is a function of the view runs once per state of the deck. */
  private containerKeys(instance: ContainerInstance): readonly Key[] {
    const content = instance.content;
    if (content === undefined) return [];
    if (typeof content !== "function") return content;
    if (instance.keys !== undefined && this.host.fresh(instance.keys)) return instance.keys.value;
    const where = `the container at ${instance.page} ${String(instance.row)},${String(instance.column)}`;
    const deps = newDeps();
    const value = this.sized(() => inPhase({ kind: "drawing", what: where }, () => content(this.host.view(deps))));
    instance.keys = { deps, beat: this.host.beat(), page: this.host.page(), value };
    return value;
  }

  /** Look up the authored dial at this number for drawing or input. */
  dialSpec(number: DialNumber): DialSpec<unknown> | undefined {
    const placed: Dial | undefined = this.controls.dials?.[number];
    return placed === undefined ? undefined : controlSpec(placed).spec;
  }

  /** Look up the authored layer for drawing or touch routing. */
  layerSpec(): StripLayerSpec<unknown> | undefined {
    return this.controls.strip === undefined ? undefined : controlSpec(this.controls.strip).spec;
  }

  /** The key at a cell of a page: a showing container's, else the one placed there. Containers show only on the page showing. */
  keyAt(page: string, row: number, column: number): Key | undefined {
    return this.findControl(page, row, column)?.key;
  }

  /** The control at a cell of a page, and the key it lays there now, as {@link keyAt} finds it; `undefined` where nothing sits. */
  findControl(page: string, row: number, column: number): KeyAt | undefined {
    const cell = this.cells.get(page)?.get(`${String(row)},${String(column)}`);
    if (page === this.host.page()) {
      const showing = cell?.containers.find((instance) => instance.scope !== undefined);
      if (showing?.scope !== undefined) {
        const index = (row - showing.row) * showing.spec.area.columns + (column - showing.column);
        return { key: this.containerKeys(showing)[index], showing: showing.scope };
      }
    }
    return cell?.key === undefined ? undefined : { key: cell.key, showing: undefined };
  }

  /** Check the exact key that owes cleanup without resolving unrelated containers. */
  keyStillThere(row: number, column: number, key: Key, scope: ContentScope | undefined): boolean {
    const page = this.host.page();
    const cell = this.cells.get(page)?.get(`${String(row)},${String(column)}`);
    for (const instance of cell?.containers ?? []) {
      this.resolveContainer(instance);
    }
    const showing = cell?.containers.find((instance) => instance.scope !== undefined);
    if (showing?.scope !== scope) return false;
    if (showing === undefined) return cell?.key === key;
    return this.findControl(page, row, column)?.key === key;
  }
}
