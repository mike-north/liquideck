import { action, KeyDownEvent, SingletonAction, WillAppearEvent } from "@elgato/streamdeck";

/**
 * The one visible action this throwaway plugin exposes. It exists so the plugin has something to
 * place on a key (and in the bundled profile); the experiment itself is about install, deep links
 * and the runtime environment, not about this action's behaviour.
 */
@action({ UUID: "com.liquideck.exp04-install.increment" })
export class IncrementCounter extends SingletonAction<CounterSettings> {
	override async onWillAppear(ev: WillAppearEvent<CounterSettings>): Promise<void> {
		if (ev.action.isKey()) {
			await ev.action.setTitle(`${ev.payload.settings.count ?? 0}`);
		}
	}

	override async onKeyDown(ev: KeyDownEvent<CounterSettings>): Promise<void> {
		const { settings } = ev.payload;
		settings.count = (settings.count ?? 0) + 1;
		await ev.action.setSettings(settings);
		await ev.action.setTitle(`${settings.count}`);
	}
}

/** Persisted per-key settings for {@link IncrementCounter}. */
type CounterSettings = {
	count?: number;
};
