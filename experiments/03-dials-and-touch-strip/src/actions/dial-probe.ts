/**
 * The single probe action for experiment 03.
 *
 * Responsibilities:
 *  - on appear, show the full-slice PNG test pattern (step 1 of the brief);
 *  - on dial press, advance through a fixed list of layouts that exercise
 *    `pixmap` (PNG 1x, PNG 2x, SVG, oversized rect), `text`, `bar` and `gbar`;
 *  - on dial rotate, move a 0..100 value that drives the bar/gbar/text items;
 *  - log every encoder event with its full payload to `events.jsonl`.
 */
import streamDeck, {
	action,
	type DialDownEvent,
	type DialRotateEvent,
	type DialUpEvent,
	type DidReceiveSettingsEvent,
	type KeyDownEvent,
	type KeyUpEvent,
	type TouchTapEvent,
	type WillAppearEvent,
	type WillDisappearEvent,
	SingletonAction,
} from "@elgato/streamdeck";
import { existsSync, readFileSync, watchFile } from "node:fs";
import { dirname, join } from "node:path";
import { EVENT_LOG_PATH, logEvent } from "../event-log.js";
import { renderPattern, renderPatternSvg } from "../pattern.js";

/** The dial action type as the SDK hands it to encoder handlers (default settings shape). */
type ProbeDial = DialUpEvent["action"];

/** A named layout step: which layout file to set and what feedback to send once it is active. */
type Step = {
	name: string;
	layout: string;
	feedback: (value: number) => Record<string, unknown>;
};

/** Plain white key image for the lab protocol's camera orientation check (top-left key lit). */
const whiteKeySvg =
	"data:image/svg+xml;base64," +
	Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144"><rect width="144" height="144" fill="#ffffff"/></svg>').toString("base64");

const pngPattern1x = renderPattern(200, 100, 10).toDataUri();
const pngPattern2x = renderPattern(400, 200, 10).toDataUri();
const pngPatternOversize = renderPattern(400, 200, 20).toDataUri();
const svgPattern = renderPatternSvg(200, 100);
const svgPatternB64 = "data:image/svg+xml;base64," + Buffer.from(svgPattern).toString("base64");
const svgSimple = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="#c02020"/><circle cx="100" cy="50" r="40" fill="#20c020"/></svg>';
const svgSimpleB64 = "data:image/svg+xml;base64," + Buffer.from(svgSimple).toString("base64");
const pngHalf = renderPattern(100, 100, 10).toDataUri();

/**
 * The sequence a dial press walks through. The first entry is also what is
 * shown on appear, so step 1 of the brief needs no interaction at all.
 */
const STEPS: readonly Step[] = [
	{ name: "pixmap-png-1x (200x100, ticks 10px)", layout: "layouts/pattern.json", feedback: () => ({ img: pngPattern1x }) },
	{ name: "pixmap-png-2x (400x200 into 200x100 rect)", layout: "layouts/pattern.json", feedback: () => ({ img: pngPattern2x }) },
	{ name: "pixmap-svg (inline SVG string)", layout: "layouts/pattern.json", feedback: () => ({ img: svgPattern }) },
	{
		name: "items (text + pixmap + bar + gbar)",
		layout: "layouts/items.json",
		feedback: (v) => ({ label: "text item", bar: v, gbar: v, value: `v=${v}` }),
	},
	{ name: "builtin-$B1 (title/icon/value/indicator)", layout: "$B1", feedback: (v) => ({ title: "$B1", value: `${v}`, indicator: v }) },
	{ name: "oversize (rect 400x200 pixmap)", layout: "layouts/oversize.json", feedback: () => ({ img: pngPatternOversize }) },
	// 6..: variants added after the first camera pass, to explain what steps 2 and 5 showed.
	{ name: "svg-b64 (pattern SVG as data URI)", layout: "layouts/pattern.json", feedback: () => ({ img: svgPatternB64 }) },
	{ name: "svg-simple (inline, rect + circle)", layout: "layouts/pattern.json", feedback: () => ({ img: svgSimple }) },
	{ name: "svg-simple-b64", layout: "layouts/pattern.json", feedback: () => ({ img: svgSimpleB64 }) },
	{ name: "wide (rect 400x100, 400x200 png)", layout: "layouts/wide.json", feedback: () => ({ img: pngPatternOversize }) },
	{ name: "offset (rect x=100, 200x100 png)", layout: "layouts/offset.json", feedback: () => ({ img: pngPattern1x }) },
	{ name: "split (two 100x100 pixmaps + text overlay)", layout: "layouts/split.json", feedback: () => ({ left: pngHalf, right: svgSimpleB64 }) },
	{ name: "empty-feedback (pattern layout, no img)", layout: "layouts/pattern.json", feedback: () => ({}) },
	{ name: "$B1-title-only (value/indicator unset)", layout: "$B1", feedback: () => ({ title: "only title" }) },
	{ name: "items-partial (label only)", layout: "layouts/items.json", feedback: () => ({ label: "label only" }) },
	// 15, 16: fixed values, to test whether item state persists across a layout switch and back.
	{ name: "items-v20 (fixed)", layout: "layouts/items.json", feedback: () => ({ label: "v20", bar: 20, gbar: 20, value: "v=20" }) },
	{ name: "$B1-v77 (fixed)", layout: "$B1", feedback: () => ({ title: "B1 v77", value: "77", indicator: 77 }) },
];

/**
 * Out-of-band control for the operator: `control.json` next to the event log,
 * `{ "step": N }`. Polled every 500 ms; a changed step is applied to every dial
 * so layouts can be cycled on camera without a physical dial press.
 */
const CONTROL_PATH = join(dirname(EVENT_LOG_PATH), "control.json");

@action({ UUID: "com.liquideck.exp03-dials.probe" })
export class DialProbe extends SingletonAction {
	/** Last step read from control.json, so only changes are applied. */
	private controlStep: number | undefined;
	/** Last marker text written to the log, so each marker is logged once. */
	private lastMarker: string | undefined;

	constructor() {
		super();
		watchFile(CONTROL_PATH, { interval: 500 }, () => void this.applyControl());
	}

	/** Reads control.json and, when its step changed, applies it to all dials. */
	private async applyControl(): Promise<void> {
		if (!existsSync(CONTROL_PATH)) return;
		let step: number;
		try {
			const control = JSON.parse(readFileSync(CONTROL_PATH, "utf8"));
			// A marker is a free-text note from the operator, written into the log to delimit gesture phases.
			if (typeof control.marker === "string" && control.marker !== this.lastMarker) {
				this.lastMarker = control.marker;
				logEvent("probe.marker", { marker: control.marker });
			}
			step = Number(control.step);
		} catch {
			return;
		}
		if (!Number.isInteger(step) || step === this.controlStep) return;
		this.controlStep = step;
		logEvent("probe.control", { step });
		for (const a of this.actions) {
			if (!a.isDial()) continue;
			this.stepByContext.set(a.id, ((step % STEPS.length) + STEPS.length) % STEPS.length);
			await this.applyStep(a.id, a);
		}
	}

	/** Current layout step per action instance (context id). */
	private readonly stepByContext = new Map<string, number>();
	/** Current 0..100 value per action instance, moved by rotation. */
	private readonly valueByContext = new Map<string, number>();
	/** performance.now() at the last dialDown per action instance, to show hold time on release. */
	private readonly downAt = new Map<string, number>();

	override async onWillAppear(ev: WillAppearEvent): Promise<void> {
		logEvent("willAppear", ev.payload);
		if (ev.action.isKey()) {
			// Keypad placement exists only for the orientation check: light the key solid white.
			await ev.action.setImage(whiteKeySvg);
			return;
		}
		if (!ev.action.isDial()) return;
		this.stepByContext.set(ev.action.id, 0);
		this.valueByContext.set(ev.action.id, 50);
		await this.applyStep(ev.action.id, ev.action);
	}

	override onWillDisappear(ev: WillDisappearEvent): void {
		logEvent("willDisappear", ev.payload);
	}

	override onDidReceiveSettings(ev: DidReceiveSettingsEvent): void {
		logEvent("didReceiveSettings", ev.payload);
	}

	/**
	 * Shows a one-line note on the slice for the event just received, so a human
	 * at the deck can tell that a gesture registered. Only the item layouts have
	 * a text slot; on other layouts this is a no-op.
	 */
	private async flash(dial: ProbeDial, note: string): Promise<void> {
		const step = STEPS[this.stepByContext.get(dial.id) ?? 0]!;
		if (step.layout === "layouts/items.json") await dial.setFeedback({ label: note } as never);
		else if (step.layout === "$B1") await dial.setFeedback({ title: note } as never);
	}

	override async onDialRotate(ev: DialRotateEvent): Promise<void> {
		logEvent("dialRotate", ev.payload);
		await this.flash(ev.action, `rot ${ev.payload.ticks > 0 ? "+" : ""}${ev.payload.ticks}${ev.payload.pressed ? " held" : ""}`);
		const id = ev.action.id;
		const v = Math.max(0, Math.min(100, (this.valueByContext.get(id) ?? 50) + ev.payload.ticks));
		this.valueByContext.set(id, v);
		const step = STEPS[this.stepByContext.get(id) ?? 0]!;
		// Only the item-based layouts react to rotation; the patterns stay static so the camera shot is clean.
		if (step.layout === "layouts/items.json" || step.layout === "$B1") {
			await ev.action.setFeedback(step.feedback(v) as never);
		}
	}

	override async onDialDown(ev: DialDownEvent): Promise<void> {
		logEvent("dialDown", ev.payload);
		this.downAt.set(ev.action.id, performance.now());
		await this.flash(ev.action, "DOWN");
	}

	override async onDialUp(ev: DialUpEvent): Promise<void> {
		logEvent("dialUp", ev.payload);
		const id = ev.action.id;
		const held = Math.round(performance.now() - (this.downAt.get(id) ?? performance.now()));
		// Pressing no longer cycles layouts (that was for the solo camera pass); it reports the hold time instead.
		await this.flash(ev.action, `UP ${held} ms`);
	}

	override onKeyDown(ev: KeyDownEvent): void {
		logEvent("keyDown", ev.payload);
	}

	override onKeyUp(ev: KeyUpEvent): void {
		logEvent("keyUp", ev.payload);
	}

	override async onTouchTap(ev: TouchTapEvent): Promise<void> {
		logEvent("touchTap", ev.payload);
		const [x, y] = ev.payload.tapPos;
		await this.flash(ev.action, `${ev.payload.hold ? "HOLD" : "tap"} ${x},${y}`);
	}

	/** Sets the layout for a step, then sends its initial feedback, logging both. */
	private async applyStep(id: string, dial: ProbeDial): Promise<void> {
		const idx = this.stepByContext.get(id) ?? 0;
		const step = STEPS[idx]!;
		const v = this.valueByContext.get(id) ?? 50;
		logEvent("probe.setFeedbackLayout", { context: id, step: idx, name: step.name, layout: step.layout });
		try {
			await dial.setFeedbackLayout(step.layout);
			const fb = step.feedback(v);
			logEvent("probe.setFeedback", { context: id, step: idx, keys: Object.keys(fb), bytes: JSON.stringify(fb).length });
			await dial.setFeedback(fb as never);
		} catch (err) {
			logEvent("probe.error", { context: id, step: idx, error: String(err) });
			streamDeck.logger.error(`step ${idx} (${step.name}) failed: ${String(err)}`);
		}
	}
}
