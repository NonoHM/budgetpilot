import { goto, invalidate } from '$app/navigation';
import { navigating, page } from '$app/state';
import { addressOf } from './address';
import { Connection, isUnreachable, type Destination } from './connection.svelte';

/** A small file served with the app's own scripts: no session, no database, never kept. */
const PROBE = '/_app/version.json';
const PROBE_TIMEOUT_MS = 5_000;

const browserFetch: typeof fetch | undefined =
	typeof window === 'undefined' ? undefined : window.fetch.bind(window);

async function probe(): Promise<boolean> {
	try {
		const signal = AbortSignal.timeout(PROBE_TIMEOUT_MS);
		// `manual`: a sign-in page in front of the app sends elsewhere, and that is an answer.
		const init: RequestInit = { cache: 'no-store', redirect: 'manual', signal };
		return !isUnreachable(await browserFetch!(PROBE, init));
	} catch {
		return false;
	}
}

function place(address: string): 'next' | 'here' | null {
	if (navigating.to && addressOf(navigating.to.url) === address) return 'next';
	return addressOf(page.url) === address ? 'here' : null;
}

/** Where the browser is in the history, in SvelteKit's own count. */
const position = (): number => history.state?.['sveltekit:metadata']?.historyIndex ?? 0;
let shownAt = 0;

/**
 * To call before each page change. SvelteKit says so for the first of several made in a row only,
 * which is the one that starts from the page on screen.
 */
export function leaves({ type, delta = 0 }: { type: string; delta?: number }) {
	// Back and Forward have already moved the address.
	shownAt = position() - (type === 'popstate' ? delta : 0);
	connection.leaves();
}

/** Moves in the history, and ends once SvelteKit has followed. */
async function travel(delta: number): Promise<void> {
	await new Promise((moved) => {
		addEventListener('popstate', moved, { once: true });
		history.go(delta);
	});
	// SvelteKit reads the address before it says that it is navigating.
	await new Promise((next) => setTimeout(next));
	await navigating.complete?.catch(() => {});
}

async function stay(): Promise<Destination> {
	if (!navigating.to) return { href: page.url.href };
	const { href } = navigating.to.url;
	const back = navigating.type === 'popstate';
	const moved = position() - shownAt;
	if (moved) {
		await travel(-moved);
	} else {
		const here = page.shallow?.url ?? page.url;
		const options = { shallow: true, replace: true, reset: false, state: page.state };
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- the address already shown
		await goto(here.href, options);
	}
	// Nothing depends on it: SvelteKit forgets the failed preload, which the next press would reuse.
	void invalidate('connection:lost', true);
	return back && moved ? { href, delta: moved } : { href };
}

async function open({ href, delta, full }: Destination): Promise<void> {
	if (full) location.assign(href);
	else if (delta) await travel(delta);
	else {
		// A filter keeps the reader's place; another page starts at its top, as a link does.
		const to = new URL(href);
		const reset = to.pathname !== page.url.pathname;
		// Only for the page shown: given up on the way, a full refresh would fall on that page instead.
		const refreshAll = addressOf(to) === addressOf(page.url);
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- SvelteKit's own address
		await goto(href, { reset, refreshAll });
	}
}

export const connection = new Connection({
	fetch: (input, init) => browserFetch!(input, init),
	probe,
	place,
	stay,
	open
});
