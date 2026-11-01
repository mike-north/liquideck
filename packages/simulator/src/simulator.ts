/**
 * The simulator's deck model: a Stream Deck in memory.
 *
 * Like every surface it talks to buttons through two channels only: input
 * events in, render descriptions out. It adds what a surface with a physical
 * layout needs on top of that: slots to host buttons at, core's render
 * scheduler to turn descriptions into paced frames, and the image FIFO
 * between a frame and the key that shows it. A key the layout feeds from a
 * source receives that source's events as input too, from the live source
 * supplied at creation or, failing that, from the definition mounted as the
 * real client, and the model polls those sources on its clock through
 * core's poller, as the real deck does: a source is refreshed at the first
 * tick and then once per cadence, so `pnpm run dev` shows live data with
 * nobody calling `refresh`. The model has no screen; the viewer draws it,
 * and a test reads it directly.
 *
 * The scheduler and the FIFO play different parts. The scheduler is the
 * plugin's side: it holds the frame budget and decides when a frame goes
 * out. The FIFO is the Stream Deck app's side: it takes whatever it is given,
 * one image per service time, and never drops one. With the scheduler doing
 * its job the FIFO is always nearly empty; if the scheduler ever over-sent,
 * the FIFO would show it as lag, exactly as the device would.
 */

import {
  KEY_IMAGE_MS,
  bindSources,
  createButton,
  createFlow,
  createRenderScheduler,
  createSource,
  createSourcePoller,
  deviceFacts,
} from "@liquideck/core";
import type {
  Button,
  ButtonDefinition,
  DeckLayout,
  DeviceFacts,
  Flow,
  FlowPlacement,
  FlowSurface,
  FrameDescription,
  KeySlot,
  Source,
} from "@liquideck/core";

import { createImageFifo } from "./fifo.js";

/**
 * What a simulator needs to stand in for a deck.
 *
 * @public
 */
export interface SimulatorOptions {
  /**
   * The deck to simulate: the device, whose facts give the layout and the
   * valid slots, and the buttons to mount on its keys at creation.
   */
  readonly layout: DeckLayout;
  /**
   * The clock the scheduler and the image FIFO run on, in ms.
   *
   * Defaults to `performance.now`. A test passes its own so delivery times
   * are plain numbers it controls.
   */
  readonly now?: () => number;
  /**
   * Live sources standing in for source definitions the layout names,
   * matched by name, such as a mock in a test. A definition no supplied
   * source stands in for is mounted as the real client. The simulator polls
   * every bound source, supplied or mounted, on its clock.
   */
  readonly sources?: readonly Source<unknown>[];
}

/**
 * A deck in memory: slots that host buttons, and keys that show what the
 * buttons emit once the scheduler has sent it and the image FIFO delivered it.
 *
 * Input goes in through {@link Simulator.click}; what each key shows comes out
 * through {@link Simulator.displayed}. Between them a description becomes
 * frames in the scheduler, each frame waits in the FIFO like a real key
 * image, and {@link Simulator.tick} moves both along.
 *
 * @public
 */
export interface Simulator {
  /** The device being simulated. */
  readonly device: DeviceFacts;

  /**
   * Mount a button definition at a key slot.
   *
   * The button starts at its `initialState` and its first frame is queued
   * for the key at once. Placing on an occupied slot replaces the button
   * there with a fresh mount.
   *
   * @param slot - Where to host the button; must lie inside the device's key grid.
   * @param definition - The button to mount.
   * @throws RangeError when the slot is outside the key grid.
   */
  place<State>(slot: KeySlot, definition: ButtonDefinition<State>): void;

  /**
   * Click a key, the way a finger presses it on the real deck.
   *
   * The button hosted at the slot receives one tap, and the frame for the
   * description it emits is queued for the key. A click on an empty slot
   * does nothing, as on a deck.
   *
   * @param slot - The key that was clicked.
   */
  click(slot: KeySlot): void;

  /** SPIKE: turn a dial by some signed ticks; reaches the flow that owns the dial. */
  rotate(dial: number, ticks: number): void;

  /** SPIKE: press and release a dial; reaches the flow that owns the dial. */
  pressDial(dial: number): void;

  /** SPIKE: what a strip slice shows right now, or `undefined` when nothing owns it. */
  displayedSlice(dial: number): FrameDescription | undefined;

  /**
   * What a key shows right now.
   *
   * @param slot - The key to read.
   * @returns The last frame the FIFO delivered to the key, or `undefined` for
   * a key nothing has reached yet, an empty slot, or a slot outside the key
   * grid (no `RangeError`, unlike {@link Simulator.place}).
   */
  displayed(slot: KeySlot): FrameDescription | undefined;

  /**
   * Whether the key at a slot is showing an effect rather than a still frame.
   *
   * @param slot - The key to ask about.
   * @returns `true` while the button there is showing an effect; `false` for
   * a still key, an empty slot, or a slot outside the key grid (no
   * `RangeError`, unlike {@link Simulator.place}).
   */
  isAnimating(slot: KeySlot): boolean;

  /**
   * Advance the deck to the current time: let the scheduler send the frames
   * that are due into the FIFO, refresh every source whose cadence has
   * passed, deliver every queued frame whose time has come, and tell
   * subscribers if any key changed.
   *
   * @returns How many ms until the simulator next has something to do (a
   * frame comes due in the scheduler or the FIFO, or a source is due a
   * refresh), or `undefined` when no key is animating, the FIFO is empty and
   * the layout has no sources.
   */
  tick(): number | undefined;

  /**
   * Wait for every source refresh a tick has started to deliver its event
   * to its key. What it delivered is then in the FIFO, shown by the next
   * tick. Resolves at once when no refresh is in flight.
   *
   * @returns Resolves once the refreshes have delivered.
   */
  settled(): Promise<void>;

  /** How many frames are still waiting in the FIFO. */
  readonly backlog: number;

  /**
   * Be told when the deck needs looking at: after a tick that changed what
   * some key shows, and when a source delivers to a key between ticks, so
   * that whatever drives the clock ticks again soon rather than sleeping
   * until the next cadence.
   *
   * @param listener - Called once per such moment.
   * @returns A function that removes the listener.
   */
  subscribe(listener: () => void): () => void;
}

/** A frame on its way to a key. */
interface KeyImage {
  readonly key: string;
  readonly frame: FrameDescription;
}

/** The map key for a slot, so slots compare by position rather than identity. */
function slotKey(slot: KeySlot): string {
  return `${String(slot.row)},${String(slot.column)}`;
}

/**
 * Create a simulated deck from a layout.
 *
 * Every placement in the layout is mounted as if by {@link Simulator.place},
 * so each button's first frame is already queued when this returns, and
 * every placement that names a source is subscribed to the live source
 * standing in for it, so a source's events reach the key as a click does.
 * The sources are polled from {@link Simulator.tick}; nothing is refreshed
 * until the first tick.
 *
 * @param options - The layout to simulate and, optionally, the clock and the
 * live sources.
 * @returns A deck model showing the layout once its first tick delivers.
 * @throws RangeError when a placement's slot is outside the device's key
 * grid, two placements name the same slot, or a supplied source has a name
 * the layout never feeds a key from.
 *
 * @public
 */
export function createSimulator(options: SimulatorOptions): Simulator {
  const device = deviceFacts(options.layout.device);
  const now = options.now ?? (() => performance.now());
  const buttons = new Map<string, Button>();
  const shown = new Map<string, FrameDescription>();
  const fifo = createImageFifo<KeyImage>(KEY_IMAGE_MS);
  const listeners = new Set<() => void>();
  /** The time of the tick in progress, so the scheduler's sink enqueues at it. */
  let ticking = 0;
  const scheduler = createRenderScheduler({
    sink: (key, frame) => {
      fifo.enqueue({ key, frame }, ticking);
    },
  });

  function assertInGrid(slot: KeySlot): void {
    const { rows, columns } = device.keys;
    const inGrid =
      Number.isInteger(slot.row) &&
      Number.isInteger(slot.column) &&
      slot.row >= 0 &&
      slot.row < rows &&
      slot.column >= 0 &&
      slot.column < columns;
    if (!inGrid) {
      throw new RangeError(
        `Slot ${slotKey(slot)} is outside the ${String(columns)}x${String(rows)} key grid of the ${device.name}.`,
      );
    }
  }

  /**
   * Hand a description to the scheduler and let it send what the budget
   * allows right away, so a still frame enters the FIFO at the moment it is
   * emitted, as the plugin's does; the budget still decides, so an effect's
   * pace is unchanged.
   */
  function show(key: string, description: ReturnType<Button["render"]>): void {
    scheduler.show(key, description);
    ticking = now();
    scheduler.tick(ticking);
  }

  // SPIKE: flows. Each mounted flow covers some slots with its own keys; a
  // covered slot shows the flow's key, and when the flow stops covering it
  // the base button there (never unmounted) is shown again from its state.
  const slices = new Map<number, FrameDescription>();
  const overlay = new Map<string, { readonly index: number; readonly key: string }>();
  interface MountedFlow {
    readonly flow: Flow;
    readonly placement: FlowPlacement;
    covered: Set<string>;
  }
  const flows: MountedFlow[] = [];

  function clear(key: string): void {
    scheduler.forget(key);
    shown.delete(key);
  }

  function applySurface(index: number, surface: FlowSurface): void {
    const mounted = flows[index];
    if (mounted === undefined) {
      return;
    }
    const { placement } = mounted;
    const origin = placement.region === undefined ? { row: 0, column: 0 } : { row: placement.region.rows[0], column: placement.region.columns[0] };
    const next = new Set<string>();
    for (const flowKey of surface.keys ?? []) {
      const slot = { row: origin.row + flowKey.at.row, column: origin.column + flowKey.at.column };
      assertInGrid(slot);
      if (placement.region !== undefined) {
        const { rows, columns } = placement.region;
        if (slot.row > rows[1] || slot.column > columns[1]) {
          throw new RangeError(`Flow key ${flowKey.key} at ${slotKey(slot)} lies outside the flow's region.`);
        }
      }
      const key = slotKey(slot);
      next.add(key);
      overlay.set(key, { index, key: flowKey.key });
      show(key, flowKey.show);
    }
    for (const key of mounted.covered) {
      if (next.has(key)) {
        continue;
      }
      overlay.delete(key);
      const button = buttons.get(key);
      if (button === undefined) {
        clear(key);
      } else {
        show(key, button.render());
      }
    }
    mounted.covered = next;
    if (placement.dial !== undefined) {
      if (surface.strip === undefined) {
        slices.delete(placement.dial);
      } else {
        slices.set(placement.dial, surface.strip);
      }
    }
    notify();
  }

  function flowOwning(dial: number): number {
    return flows.findIndex((mounted) => mounted.placement.dial === dial);
  }

  function place(slot: KeySlot, definition: ButtonDefinition<unknown>): void {
    assertInGrid(slot);
    const button = createButton(definition);
    const key = slotKey(slot);
    buttons.set(key, button);
    scheduler.forget(key);
    show(key, button.render());
  }

  const taken = new Set<string>();
  for (const placement of options.layout.keys) {
    const key = slotKey(placement.slot);
    if (taken.has(key)) {
      throw new RangeError(`Slot ${key} is placed twice in the layout.`);
    }
    taken.add(key);
    place(placement.slot, placement.button);
  }

  function notify(): void {
    for (const listener of listeners) {
      listener();
    }
  }

  // SPIKE: a supplied source may stand in for a flow's source too; keep
  // those away from `bindSources`, which knows only the keys' sources.
  const flowSourceNames = new Set((options.layout.flows ?? []).flatMap((placement) => (placement.source === undefined ? [] : [placement.source.name])));
  const bound = bindSources(
    options.layout,
    (options.sources ?? []).filter((source) => !flowSourceNames.has(source.name)),
  );
  const flowSources: Source<unknown>[] = [];
  for (const placement of options.layout.flows ?? []) {
    const flow = createFlow(placement.flow, placement.actions);
    const index = flows.push({ flow, placement, covered: new Set() }) - 1;
    if (placement.source !== undefined) {
      const definition = placement.source;
      const source =
        (options.sources ?? []).find((supplied) => supplied.name === definition.name) ??
        [...bound.values()].find((live) => live.name === definition.name) ??
        createSource(definition);
      if (![...bound.values()].includes(source)) {
        flowSources.push(source);
      }
      source.subscribe((event) => {
        applySurface(index, flow.deliver(event));
      });
    }
  }
  for (const [index, mounted] of flows.entries()) {
    applySurface(index, mounted.flow.surface());
  }
  const poller = createSourcePoller([...bound.values(), ...flowSources]);
  for (const [placement, source] of bound) {
    const key = slotKey(placement.slot);
    source.subscribe((event) => {
      const button = buttons.get(key);
      if (button !== undefined) {
        show(key, button.deliver(event));
        notify();
      }
    });
  }

  /** The smaller of two waits, where `undefined` means nothing to wait for. */
  function soonest(a: number | undefined, b: number | undefined): number | undefined {
    if (a === undefined) {
      return b;
    }
    return b === undefined ? a : Math.min(a, b);
  }

  return {
    device,
    place,
    click(slot) {
      const key = slotKey(slot);
      const covering = overlay.get(key);
      if (covering !== undefined) {
        const mounted = flows[covering.index];
        if (mounted !== undefined) {
          applySurface(covering.index, mounted.flow.deliver({ type: "tap", key: covering.key }));
        }
        return;
      }
      const button = buttons.get(key);
      if (button === undefined) {
        return;
      }
      show(key, button.deliver({ type: "tap" }));
    },
    rotate(dial, ticks) {
      const index = flowOwning(dial);
      const mounted = flows[index];
      if (mounted !== undefined) {
        applySurface(index, mounted.flow.deliver({ type: "rotate", ticks }));
      }
    },
    pressDial(dial) {
      const index = flowOwning(dial);
      const mounted = flows[index];
      if (mounted !== undefined) {
        applySurface(index, mounted.flow.deliver({ type: "press" }));
      }
    },
    displayedSlice: (dial) => slices.get(dial),
    displayed: (slot) => shown.get(slotKey(slot)),
    isAnimating: (slot) => scheduler.isAnimating(slotKey(slot)),
    tick() {
      ticking = now();
      const scheduled = scheduler.tick(ticking);
      const polled = poller.tick(ticking);
      const delivered = fifo.drain(ticking);
      for (const { key, frame } of delivered) {
        shown.set(key, frame);
      }
      if (delivered.length > 0) {
        notify();
      }
      const due = fifo.nextDue();
      const queued = due === undefined ? undefined : Math.max(0, due - ticking);
      return soonest(soonest(scheduled, queued), polled);
    },
    settled: () => poller.settled(),
    get backlog() {
      return fifo.pending;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
