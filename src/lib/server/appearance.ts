import type { Cookies } from '@sveltejs/kit';
import { isPrimaryLook, parsePrimaryLook, type PrimaryLook } from '$lib/domain/appearance';
import { areSecureCookiesEnabled } from '$lib/server/auth';

/**
 * Where the look lives (#1237): a cookie per browser, the way the language rides on
 * PARAGLIDE_LOCALE. No column on the member, so nothing stored server side. Read by the hook for
 * the first paint and by the settings page; written only by the settings action.
 */
export const PRIMARY_LOOK_COOKIE = 'bp-primary';

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

export function readPrimaryLook(cookies: Pick<Cookies, 'get'>): PrimaryLook {
	return parsePrimaryLook(cookies.get(PRIMARY_LOOK_COOKIE));
}

/** Writes a listed look and returns it; returns null and writes nothing for anything else. */
export function writePrimaryLook(
	cookies: Pick<Cookies, 'set'>,
	raw: FormDataEntryValue | null
): PrimaryLook | null {
	if (!isPrimaryLook(raw)) return null;
	cookies.set(PRIMARY_LOOK_COOKIE, raw, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: areSecureCookiesEnabled(),
		maxAge: ONE_YEAR_SECONDS
	});
	return raw;
}
