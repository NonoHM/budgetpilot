import { tick } from 'svelte';
import type { SubmitFunction } from '$app/forms';
import { invalidateAll } from '$app/navigation';
import * as m from '$lib/paraglide/messages';
import { REAUTH_FIELDS } from '$lib/domain/reauthFields';

/**
 * The three times of a dialog that re-authenticates (Planche 5f): it stays mounted on a refusal, with
 * the sentence inside it where the press was, and closes only on success.
 *
 * Measured before, at 390 px on the build: the native POST reloaded the page at the top, closed the
 * dialog and left the only sentence below the fold (y 1294 for revoke, y 2644 for restore) with the
 * focus on the body, so a wrong password read as a press that did nothing. A restore also lost the
 * chosen file.
 */
export class ReauthDialog {
	phase = $state<'idle' | 'busy' | 'error'>('idle');
	formEl = $state<HTMLFormElement | null>(null);
	/**
	 * What failed. `answered` separates the two failures ConfirmDialog's contract tells apart: a
	 * server that said no is retried; a request that got no answer is not retried blind, the page is
	 * refreshed instead. An action's `fail` may add `field`, the name of the input it refused, or
	 * `field: null` when no input can change the answer (#1523); left out, it is the secret.
	 */
	#failure = $state<{ message: string; answered: boolean; field?: string | null } | null>(null);
	#errorKey: () => string;
	#close: () => void;
	#saved?: () => void | Promise<void>;

	/**
	 * `errorKey` is the key the action's `fail` carries its sentence under. `saved` takes over after a success, on a
	 * page that stays in use: `update` would move the focus to the top of it.
	 */
	constructor(errorKey: () => string, close: () => void, saved?: () => void | Promise<void>) {
		this.#errorKey = errorKey;
		this.#close = close;
		this.#saved = saved;
	}

	close = () => {
		// No answer: the action may have gone through, so what the page shows is read again.
		if (this.phase === 'error' && !this.#failure?.answered) void invalidateAll();
		this.phase = 'idle';
		this.#close();
	};

	/** Back to the field after an answered refusal: the person has started to correct it. */
	resume = () => {
		if (this.phase === 'error' && this.#failure?.answered) this.phase = 'idle';
	};

	submit: SubmitFunction = ({ formData }) => {
		const proved = Object.values(REAUTH_FIELDS).some((name) => formData.has(name));
		this.phase = 'busy';
		return async ({ result, update }) => {
			if (result.type === 'failure') {
				// Posted on a confirmation that has ended since: the refreshed page draws the field, and
				// being put in it says more than an error whose retry has nothing to send again.
				if (!proved) {
					await invalidateAll();
					await tick();
					const field = this.#fields()[0];
					if (field) {
						this.phase = 'idle';
						await tick();
						field.focus();
						return;
					}
				}
				const message = result.data?.[this.#errorKey()];
				this.#fail(
					typeof message === 'string' ? message : m.error_generic_description(),
					true,
					result.data?.field
				);
				// The page data is refreshed under the dialog: a session already deleted
				// leaves the list instead of looping the dialog on its 404.
				if (proved) await invalidateAll();
				return;
			}
			if (result.type === 'error') {
				this.#fail(m.error_generic_description(), false);
				return;
			}
			// Before the close, which would put the value being confirmed back on screen.
			if (result.type === 'success' && this.#saved) await this.#saved();
			this.close();
			if (result.type !== 'success' || !this.#saved) await update();
		};
	};

	#fail(message: string, answered: boolean, field?: string | null) {
		this.#failure = { message, answered, field };
		this.phase = 'error';
	}

	/** The dialog's `error` slot, from what failed: retry an answer, refresh after no answer. */
	get error() {
		if (this.phase !== 'error' || this.#failure === null) return undefined;
		const { message, answered, field } = this.#failure;
		return answered && field !== null
			? { message, actionLabel: m.common_retry(), onAction: this.#retry }
			: {
					message,
					actionLabel: m.common_close(),
					onAction: () => void invalidateAll().then(this.close)
				};
	}

	/** The retry: back to the field refused. A secret is emptied, because what it held was refused. */
	#retry = () => {
		const refused = this.#failure?.field;
		this.phase = 'idle';
		void tick().then(() => {
			const named = refused && this.formEl?.querySelector<HTMLElement>(`[name="${refused}"]`);
			if (named) return named.focus();
			const fields = this.#fields();
			fields.forEach((field) => (field.value = ''));
			fields[0]?.focus();
		});
	};

	#fields = () => [
		...(this.formEl?.querySelectorAll<HTMLInputElement>(
			`input[name="${REAUTH_FIELDS.password}"], input[name="${REAUTH_FIELDS.code}"]`
		) ?? [])
	];
}
