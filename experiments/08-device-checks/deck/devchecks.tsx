/**
 * The device-check deck: one deck for the orientation check, the image
 * budget ramp, the full-slice SVG check and the strip layer check.
 *
 * Everything it shows is driven by the lab's control file through one feed,
 * `bench`, which the instrumented plugin entry (`../plugin-entry.ts`) serves
 * from `control.json`. The deck never reads a secret and calls nothing.
 *
 * Modes (`control.json` `mode`):
 * - `orient`: only key (0,0) of the page is white; every other control is black.
 * - `label`: every key names its page and position; key (3,8) flips to the next page.
 * - `bench`: the first `n` keys (row-major) and the first `slices` dial slices
 *   fade between black and white every second (`Animate` opacity, linear, so
 *   every frame of a moving key is a different image); the rest are black.
 * - `slice`: every dial slice draws the 200 x 100 test pattern.
 *
 * `layer: true` shows a 1200 x 100 strip layer with slice-boundary markers
 * over the dials' slices, in any mode.
 */
import { Animate, STREAM_DECK_PLUS_XL, at as atPlacement, defineDeck, defineFeed, dial, key, page, showPage, stripLayer, type Node, type View } from "@liquideck/core";

/** What the control file says, as the feed delivers it. */
interface Bench {
  readonly mode: string;
  readonly n: number;
  readonly slices: number;
  readonly layer: boolean;
  readonly period: number;
  readonly heavy: boolean;
}

/** The hook the instrumented entry installs: every control-file change, as it happens. */
interface DevchecksHook {
  subscribe(each: (bench: Bench) => void, signal: AbortSignal): Promise<void>;
}

const hook = (): DevchecksHook | undefined => (globalThis as { __devchecks?: DevchecksHook }).__devchecks;

export const bench = defineFeed({
  name: "bench",
  keep: 1,
  shape: { mode: "string", n: "integer", slices: "integer", layer: "boolean", period: "integer", heavy: "boolean" },
  connect: ({ emit, signal }) => hook()?.subscribe(emit, signal) ?? new Promise<void>(() => undefined),
});

const NONE: Bench = { mode: "label", n: 0, slices: 0, layer: false, period: 1000, heavy: false };
const current = (view: View): Bench => view.data(bench).value?.at(-1) ?? NONE;

const PAGES = ["p0", "p1", "p2"] as const;
const ROWS = 4;
const COLUMNS = 9;

const black = (width: number, height: number): Node => <rect width={width} height={height} fill="#000" />;

/**
 * A full-box white fade: every frame while it moves is a new image. `heavy`
 * adds what a real key draws under it (a gradient, a ring, three lines of
 * text), so each frame's SVG is the size and kind of a realistic one.
 */
const fade = (width: number, height: number, period: number, heavy = false): Node => (
  <g>
    {black(width, height)}
    {heavy ? (
      <g>
        <defs>
          <linearGradient id="bg" x1={0} y1={0} x2={1} y2={1}>
            <stop offset={0} stopColor="#203040" />
            <stop offset={1} stopColor="#402030" />
          </linearGradient>
        </defs>
        <rect width={width} height={height} fill="url(#bg)" />
        <circle cx={width / 2} cy={height / 2} r={Math.min(width, height) / 2 - 10} fill="none" stroke="#3a6" strokeWidth={8} strokeDasharray="120 40" />
        <text x={width / 2} y={height / 2 - 14} fontSize={22} fontWeight="bold" textAnchor="middle" fill="#fff">Due today</text>
        <text x={width / 2} y={height / 2 + 14} fontSize={18} textAnchor="middle" fill="#ccc">Renew passport application</text>
        <text x={width / 2} y={height / 2 + 38} fontSize={16} textAnchor="middle" fill="#999">17:00 · flagged · 3 more</text>
      </g>
    ) : null}
    <Animate opacity={[0, 1]} period={period}>
      <rect width={width} height={height} fill="#fff" opacity={heavy ? 0.85 : 1} />
    </Animate>
  </g>
);

function keyAt(pageName: string, row: number, column: number) {
  const index = row * COLUMNS + column;
  const next = PAGES[(PAGES.indexOf(pageName as (typeof PAGES)[number]) + 1) % PAGES.length] ?? "p0";
  const last = row === ROWS - 1 && column === COLUMNS - 1;
  return key({
    read: current,
    show: (it) => {
      if (it.mode === "orient") return row === 0 && column === 0 ? <rect width={144} height={144} fill="#fff" /> : black(144, 144);
      if (it.mode === "bench") return index < it.n ? fade(144, 144, it.period, it.heavy) : black(144, 144);
      return (
        <g>
          {black(144, 144)}
          <text x={72} y={52} fontSize={34} fontWeight="bold" textAnchor="middle" fill={pageName === "p0" ? "#4cf" : pageName === "p1" ? "#fc4" : "#f6c"}>
            {pageName}
          </text>
          <text x={72} y={100} fontSize={30} textAnchor="middle" fill="#fff">
            {last ? `→ ${next}` : `r${String(row)} c${String(column)}`}
          </text>
        </g>
      );
    },
    ...(last ? { tap: showPage(next) } : {}),
  });
}

/** The 200 x 100 slice test pattern: border, coloured corners, a crosshair, ruler ticks every 20 px, and the dial's number. */
function slicePattern(number: number): Node {
  const ticks: Node[] = [];
  for (let x = 20; x < 200; x += 20) ticks.push(<rect x={x - 1} y={0} width={2} height={x % 100 === 0 ? 16 : 8} fill="#fff" />);
  return (
    <g>
      <rect width={200} height={100} fill="#123" />
      <rect x={1} y={1} width={198} height={98} fill="none" stroke="#fff" strokeWidth={2} />
      <rect x={0} y={0} width={12} height={12} fill="#f00" />
      <rect x={188} y={0} width={12} height={12} fill="#0f0" />
      <rect x={0} y={88} width={12} height={12} fill="#00f" />
      <rect x={188} y={88} width={12} height={12} fill="#ff0" />
      <rect x={99} y={20} width={2} height={60} fill="#888" />
      <rect x={60} y={49} width={80} height={2} fill="#888" />
      {ticks}
      <text x={100} y={78} fontSize={26} fontWeight="bold" textAnchor="middle" fill="#fff">
        {`d${String(number)}`}
      </text>
    </g>
  );
}

function dialAt(number: 1 | 2 | 3 | 4 | 5 | 6) {
  return dial({
    read: current,
    show: (it) => {
      if (it.mode === "bench") return number <= it.slices ? fade(200, 100, it.period, it.heavy) : black(200, 100);
      if (it.mode === "slice") return slicePattern(number);
      if (it.mode === "orient") return black(200, 100);
      return (
        <g>
          {black(200, 100)}
          <text x={100} y={62} fontSize={30} textAnchor="middle" fill="#fff">
            {`dial ${String(number)}`}
          </text>
        </g>
      );
    },
  });
}

/** The 1200 x 100 layer: a magenta line on every slice boundary, a label straddling two slices, and corner markers. */
const layer = stripLayer({
  read: current,
  show: (it) => {
    if (!it.layer) return null;
    const boundaries: Node[] = [];
    for (let x = 200; x < 1200; x += 200) boundaries.push(<rect x={x - 2} y={0} width={4} height={100} fill="#f0f" />);
    return (
      <g>
        <rect width={1200} height={100} fill="#024" />
        <rect x={1} y={1} width={1198} height={98} fill="none" stroke="#fff" strokeWidth={2} />
        {boundaries}
        <rect x={0} y={0} width={14} height={14} fill="#f00" />
        <rect x={1186} y={86} width={14} height={14} fill="#ff0" />
        <text x={600} y={66} fontSize={44} fontWeight="bold" textAnchor="middle" fill="#fff">
          LAYER ACROSS SIX SLICES
        </text>
      </g>
    );
  },
});

const pageOf = (name: string) =>
  page(
    name,
    Array.from({ length: ROWS * COLUMNS }, (_, index) => {
      const row = Math.floor(index / COLUMNS);
      const column = index % COLUMNS;
      return { row, column, control: keyAt(name, row, column) };
    }).map(({ row, column, control }) => atPlacement(row, column, control)),
  );

export default defineDeck({
  device: STREAM_DECK_PLUS_XL,
  pages: PAGES.map(pageOf),
  dials: { 1: dialAt(1), 2: dialAt(2), 3: dialAt(3), 4: dialAt(4), 5: dialAt(5), 6: dialAt(6) },
  strip: layer,
});
