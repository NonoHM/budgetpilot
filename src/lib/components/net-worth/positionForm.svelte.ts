import type { SubmitFunction } from '$app/forms';
import * as m from '$lib/paraglide/messages';

/**
 * A window's own submission: a refusal stays beside what was typed, and never reaches the page
 * behind, whose own message would still be there once the window is closed.
 */
export function submitting(done: () => void) {
	let busy = $state(false);
	let error = $state<string>();
	const submit: SubmitFunction = () => {
		busy = true;
		error = undefined;
		return async ({ result, update }) => {
			if (result.type === 'failure') error = String(result.data?.error ?? '');
			else if (result.type === 'error') error = m.net_worth_error_generic();
			else await update({ reset: false });
			busy = false;
			if (result.type === 'success') done();
		};
	};
	return {
		submit,
		get busy() {
			return busy;
		},
		get error() {
			return error;
		}
	};
}
