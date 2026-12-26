/**
 * The desktop navigation column, open or collapsed to its icons. A cookie per browser, like the
 * theme (`$lib/server/appearance`), so the server's first paint already has the right width. The
 * browser writes it, not an action: the press must be instant, and a script has to read nothing
 * secret here. A value the browser sends is a claim: anything but `collapsed` is the open column.
 */
export const NAV_COLUMN_COOKIE = 'bp-nav';

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

export function isNavCollapsed(raw: string | undefined): boolean {
	return raw === 'collapsed';
}

export function navColumnCookie(collapsed: boolean, secure: boolean): string {
	return [
		`${NAV_COLUMN_COOKIE}=${collapsed ? 'collapsed' : 'expanded'}`,
		'path=/',
		`max-age=${ONE_YEAR_SECONDS}`,
		'samesite=lax',
		...(secure ? ['secure'] : [])
	].join('; ');
}
