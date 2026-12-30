import { applyAction, deserialize } from '$app/forms';

/**
 * Posts to a receipt action without `update()`, which would move the focus and take what is being
 * typed beside it. A sign-in that ended is followed.
 *
 * `refusal` is null when the action succeeded, with what it answered in `data`, else what to say. `answered` is false when nothing came
 * back: the page is then not to be reloaded, since SvelteKit replaces one it cannot load by an error.
 */
export async function postReceipt<Data = unknown>(
	action: string,
	body: FormData,
	failed: string
): Promise<{ refusal: string | null; answered: boolean; data?: Data }> {
	try {
		const response = await fetch(action, {
			method: 'POST',
			body,
			headers: { accept: 'application/json', 'x-sveltekit-action': 'true' }
		});
		const result = deserialize(await response.text());
		if (result.type === 'success') {
			return { refusal: null, answered: true, data: result.data as Data };
		}
		if (result.type === 'redirect') await applyAction(result);
		const said = result.type === 'failure' ? result.data?.receiptError : undefined;
		return { refusal: typeof said === 'string' ? said : failed, answered: true };
	} catch {
		return { refusal: failed, answered: false };
	}
}
