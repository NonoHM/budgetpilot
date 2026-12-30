import { readChoiceSetting } from '$lib/server/env/readSetting';

/**
 * HOW an alert may leave the app (#1737): one operator setting per channel, `on` unless it is closed
 * in `.env` or on /admin. A closed channel is not offered and sends nothing; the member's own setup
 * is kept, so opening it again asks nothing of them.
 */
const SETTING = {
	ntfy: 'BP_ALERT_NTFY',
	gotify: 'BP_ALERT_GOTIFY',
	apprise: 'BP_ALERT_APPRISE'
} as const;

export type AlertChannel = keyof typeof SETTING;

/** The channels open now. Read at each use, never kept: /admin changes it while the app runs. */
export function alertChannels(env: NodeJS.ProcessEnv = process.env): AlertChannel[] {
	return (Object.keys(SETTING) as AlertChannel[]).filter(
		(channel) => readChoiceSetting(SETTING[channel], env) === 'on'
	);
}

/** Boot check: a value that is neither `on` nor `off` stops the start. */
export function assertAlertChannelsConfigured(): void {
	alertChannels();
}

/**
 * A dead address is not called for ever: after this many failures in a row, three days of hourly
 * runs on one server, only a test that goes through starts it again.
 */
export const PUSH_MAX_FAILURES = 72;
