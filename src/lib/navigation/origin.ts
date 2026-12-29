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

export type HistoryStep = Pick<NavigationHistoryEntry, 'key' | 'url' | 'getState'>;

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
	name: typeof nameOf
): Origin | null {
	const pathOf = (entry?: HistoryStep) => (entry?.url ? new URL(entry.url) : null);
	const here = pathOf(entries[current])?.pathname;
	for (const entry of entries.slice(0, Math.max(current, 0)).reverse()) {
		const url = pathOf(entry);
		if (!url) return null;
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
	return history?.currentEntry
		? originOf(history.entries(), history.currentEntry.index, nameOf)
		: null;
}

/** Back in the history rather than a new visit: the scroll position and the filters come back. */
export function returnTo(origin: Origin): void {
	const result = api()?.traverseTo(origin.key);
	// Refused by an unsaved form, or overtaken by another click: the member stays where they chose.
	result?.committed?.catch(() => {});
	result?.finished?.catch(() => {});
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
