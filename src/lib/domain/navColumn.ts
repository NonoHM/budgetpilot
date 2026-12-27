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
	return browserCookie(NAV_COLUMN_COOKIE, collapsed ? 'collapsed' : 'expanded', secure);
}

/** The open column's groups that fold to their heading. The first group has none, so it stays. */
const NAV_GROUPS = ['organize'] as const;
export type NavGroup = (typeof NAV_GROUPS)[number];
export const NAV_GROUPS_COOKIE = 'bp-nav-folded';

export function foldedNavGroups(raw: string | undefined): NavGroup[] {
	const names = raw?.split('.') ?? [];
	return NAV_GROUPS.filter((group) => names.includes(group));
}

export function navGroupsCookie(folded: readonly NavGroup[], secure: boolean): string {
	return browserCookie(NAV_GROUPS_COOKIE, folded.join('.'), secure);
}

function browserCookie(name: string, value: string, secure: boolean): string {
	return [
		`${name}=${value}`,
		'path=/',
		`max-age=${ONE_YEAR_SECONDS}`,
		'samesite=lax',
		...(secure ? ['secure'] : [])
	].join('; ');
}

/** Ctrl+B, or Command+B on a Mac, as shadcn-svelte's sidebar. A modifier, never a bare letter. */
export function isNavToggleShortcut(
	event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'repeat'>,
	mac: boolean
): boolean {
	return (
		event.key.toLowerCase() === 'b' &&
		event.ctrlKey === !mac &&
		event.metaKey === mac &&
		!event.shiftKey &&
		!event.altKey &&
		!event.repeat
	);
}
