import * as m from '$lib/paraglide/messages';
import type { Locale } from '$lib/paraglide/runtime';
import { BROWSER_NAMES, OS_NAMES, type SessionDevice } from '$lib/domain/sessionDevice';

/** « Firefox on Linux », the one half that is known, or « Unknown device » (#1640). */
export function sessionDeviceLabel(
	{ browser, os }: SessionDevice,
	options: { locale?: Locale } = {}
): string {
	if (browser && os) {
		return m.session_device({ browser: BROWSER_NAMES[browser], os: OS_NAMES[os] }, options);
	}
	if (browser) return BROWSER_NAMES[browser];
	if (os) return OS_NAMES[os];
	return m.session_device_unknown({}, options);
}
