import { getContext, setContext } from 'svelte';
import { invalidate } from '$app/navigation';
import { resolve } from '$app/paths';
import { ASSISTANT_ACCESS } from './accessKey';

export const readAccessAgain = () => invalidate(ASSISTANT_ACCESS);

const OPENER = Symbol('assistant');
/** Opens the assistant from a page: from Settings, where a remote AI has to be agreed to first. */
export const setAssistantOpener = (open: () => void) => setContext(OPENER, open);
export const getAssistantOpener = () => getContext<(() => void) | undefined>(OPENER);

const TIMEOUT_MS = 10_000;

/**
 * Keeps the member's choice, then reads it again. `host` is the one the screen named. False when it was
 * not kept: no connection, or an operator who changed the host meanwhile, which the screen then shows.
 */
export async function keepChoice(use: 'on' | 'off', host: string | null): Promise<boolean> {
	const kept = await fetch(resolve('/assistant'), {
		method: 'PUT',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ use, ...(host !== null && { host }) }),
		signal: AbortSignal.timeout(TIMEOUT_MS)
	}).then(
		({ status }) => status === 204,
		() => false
	);
	await readAccessAgain();
	return kept;
}
