import * as m from '$lib/paraglide/messages';
import { BROWSER_NAMES, OS_NAMES, type SessionDevice } from '$lib/domain/sessionDevice';

/** « Firefox on Linux », the one half that is known, or « Unknown device » (#1640). */
export function sessionDeviceLabel({ browser, os }: SessionDevice): string {
	if (browser && os) return m.session_device({ browser: BROWSER_NAMES[browser], os: OS_NAMES[os] });
	if (browser) return BROWSER_NAMES[browser];
	if (os) return OS_NAMES[os];
	return m.session_device_unknown();
}
