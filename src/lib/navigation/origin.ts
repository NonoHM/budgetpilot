import { goto } from '$app/navigation';
import { nameOf } from './places';

/**
 * The screen that opened the current page, read from the browser's own history (Navigation API), so
 * no link has to carry it and a reload keeps it. A browser without that API gets `null`, and the
 * page leads to its parent.
 */
export interface Origin {
	key: string;
	href: string;
	pathname: string;
	/** The window left open on it, reopened on return. */
	left: string | null;
}

export type HistoryStep = Pick<NavigationHistoryEntry, 'key' | 'url' | 'sameDocument' | 'getState'>;

interface Left {
	name: string;
	choices?: unknown;
}

function leftOn(entry: HistoryStep): Left | null {
	const left = (entry.getState() as { left?: Left | null } | null | undefined)?.left;
	return typeof left?.name === 'string' ? left : null;
}

export function originOf(
	entries: readonly HistoryStep[],
	current: number,
	name: typeof nameOf,
	/** The page was typed, bookmarked or opened by another site: nothing before it opened it. */
	opened = false
): Origin | null {
	const pathOf = (entry?: HistoryStep) => (entry?.url ? new URL(entry.url) : null);
	const here = pathOf(entries[current])?.pathname;
	for (const entry of entries.slice(0, Math.max(current, 0)).reverse()) {
		const url = pathOf(entry);
		if (!url || (opened && !entry.sameDocument)) return null;
		if (url.pathname === here) continue;
		const known = name(url.pathname);
		if (known === 'step') continue;
		if (!known) return null;
		return {
			key: entry.key,
			href: url.pathname + url.search + url.hash,
			pathname: url.pathname,
			left: leftOn(entry)?.name ?? null
		};
	}
	return null;
}

const api = () => (typeof window === 'undefined' ? undefined : window.navigation);

export function readOrigin(): Origin | null {
	const history = api();
	if (!history?.currentEntry) return null;
	const [load] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
	return originOf(history.entries(), history.currentEntry.index, nameOf, load?.type === 'navigate');
}

/** Back in the history rather than a new visit: the scroll position and the filters come back. */
export function returnTo(origin: Origin): void {
	const result = api()?.traverseTo(origin.key);
	// Refused by an unsaved form, or overtaken by another click: the member stays where they chose.
	result?.committed?.catch(() => {});
	result?.finished?.catch(() => {});
}

/** For a page that only its parent opens: back to it, or a new visit when it is not the origin. */
export async function returnToParent(href: string): Promise<void> {
	const origin = readOrigin();
	if (origin?.pathname === href) returnTo(origin);
	// eslint-disable-next-line svelte/no-navigation-without-resolve -- resolved by the caller
	else await goto(href);
}

/** Called as the member leaves with a window open. */
export function leaveOpen(name: string, choices: unknown): void {
	api()?.updateCurrentEntry({ state: { left: { name, choices } } });
}

/** The choices of the window left open here, once: a reload does not open it again. */
export function takeLeftOpen(name: string): { choices: unknown } | null {
	const entry = api()?.currentEntry;
	const left = entry ? leftOn(entry) : null;
	if (left?.name !== name) return null;
	api()?.updateCurrentEntry({ state: null });
	return { choices: left.choices };
}
