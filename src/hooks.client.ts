import type { ClientInit, HandleClientError } from '@sveltejs/kit/hooks';
import { addressOf } from '$lib/navigation/connection.svelte';
import { connection } from '$lib/navigation/pageConnection.svelte';

/** The failures to load a page's script or style, which Vite announces before it throws them. */
const missingCode = new WeakSet<object>();

export const init: ClientInit = () => {
	window.fetch = connection.fetch;
	window.addEventListener('vite:preloadError', (event) => missingCode.add(event.payload));
};

/**
 * The data of the page arrived but not its script (#1881): some browsers never ask twice for a
 * script that failed, so that page is loaded in full, once the server answers.
 */
export const handleError: HandleClientError = async ({ error, event }) => {
	console.error(error);
	const isCode = typeof error === 'object' && error !== null && missingCode.has(error);
	if (isCode && event.url) await connection.missingCode(addressOf(event.url));
};
