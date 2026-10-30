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

	type TouchTapEvent,
	type WillAppearEvent,
	type WillDisappearEvent,
	SingletonAction,
} from "@elgato/streamdeck";
import { logEvent } from "../event-log.js";
import { renderPattern, renderPatternSvg } from "../pattern.js";

/** The dial action type as the SDK hands it to encoder handlers (default settings shape). */
type ProbeDial = DialUpEvent["action"];

/** A named layout step: which layout file to set and what feedback to send once it is active. */
type Step = {
	name: string;
	layout: string;
	feedback: (value: number) => Record<string, unknown>;
};

const pngPattern1x = renderPattern(200, 100, 10).toDataUri();
const pngPattern2x = renderPattern(400, 200, 10).toDataUri();
const pngPatternOversize = renderPattern(400, 200, 20).toDataUri();
const svgPattern = renderPatternSvg(200, 100);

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
];

@action({ UUID: "com.liquideck.exp03-dials.probe" })
export class DialProbe extends SingletonAction {
	/** Current layout step per action instance (context id). */
	private readonly stepByContext = new Map<string, number>();
	/** Current 0..100 value per action instance, moved by rotation. */
	private readonly valueByContext = new Map<string, number>();

	override async onWillAppear(ev: WillAppearEvent): Promise<void> {
		logEvent("willAppear", ev.payload);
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

	override async onDialRotate(ev: DialRotateEvent): Promise<void> {
		logEvent("dialRotate", ev.payload);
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
	}

	override async onDialUp(ev: DialUpEvent): Promise<void> {
		logEvent("dialUp", ev.payload);
		const id = ev.action.id;
		this.stepByContext.set(id, ((this.stepByContext.get(id) ?? 0) + 1) % STEPS.length);
		await this.applyStep(id, ev.action);
	}

	override onTouchTap(ev: TouchTapEvent): void {
		logEvent("touchTap", ev.payload);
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
