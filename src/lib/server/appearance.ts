import type { Cookies } from '@sveltejs/kit';
import {
	isPrimaryLook,
	isTheme,
	parsePrimaryLook,
	parseTheme,
	type PrimaryLook,
	type Theme
} from '$lib/domain/appearance';
import { areSecureCookiesEnabled } from '$lib/server/cookieTransport';

/**
 * Where the appearance lives (#1237, #1462): a cookie per browser, the way the language rides on
 * PARAGLIDE_LOCALE. No column on the member, so nothing stored server side. Read by the hook for
 * the first paint and by the settings page; written only by the settings actions.
 */
export const PRIMARY_LOOK_COOKIE = 'bp-primary';
export const THEME_COOKIE = 'bp-theme';

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

function writeChoice(cookies: Pick<Cookies, 'set'>, name: string, value: string): void {
	cookies.set(name, value, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: areSecureCookiesEnabled(),
		maxAge: ONE_YEAR_SECONDS
	});
}

export function readPrimaryLook(cookies: Pick<Cookies, 'get'>): PrimaryLook {
	return parsePrimaryLook(cookies.get(PRIMARY_LOOK_COOKIE));
}

/** Writes a listed look and returns it; returns null and writes nothing for anything else. */
export function writePrimaryLook(
	cookies: Pick<Cookies, 'set'>,
	raw: FormDataEntryValue | null
): PrimaryLook | null {
	if (!isPrimaryLook(raw)) return null;
	writeChoice(cookies, PRIMARY_LOOK_COOKIE, raw);
	return raw;
}

export function readTheme(cookies: Pick<Cookies, 'get'>): Theme {
	return parseTheme(cookies.get(THEME_COOKIE));
}

/** Writes a listed theme and returns it; returns null and writes nothing for anything else. */
export function writeTheme(
	cookies: Pick<Cookies, 'set'>,
	raw: FormDataEntryValue | null
): Theme | null {
	if (!isTheme(raw)) return null;
	writeChoice(cookies, THEME_COOKIE, raw);
	return raw;
}
