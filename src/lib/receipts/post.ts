import { applyAction, deserialize } from '$app/forms';

/**
 * Posts to a receipt action without `update()`, which would move the focus and take what is being
 * typed beside it. Null when the action succeeded, else what to say. A sign-in that ended is followed.
 */
export async function postReceipt(
	action: string,
	body: FormData,
	failed: string
): Promise<string | null> {
	try {
		const response = await fetch(action, {
			method: 'POST',
			body,
			headers: { accept: 'application/json', 'x-sveltekit-action': 'true' }
		});
		const result = deserialize(await response.text());
		if (result.type === 'success') return null;
		if (result.type === 'redirect') await applyAction(result);
		const said = result.type === 'failure' ? result.data?.receiptError : undefined;
		return typeof said === 'string' ? said : failed;
	} catch {
		return failed;
	}
}
