import type { LocalLlmFailureCode } from '$lib/domain/failureCodes';
import * as m from '$lib/paraglide/messages';
import type { Outcome } from './conversation.svelte';

const MODEL: Record<LocalLlmFailureCode, () => string> = {
	cold_start: m.assistant_failed_cold_start,
	unreachable: m.assistant_failed_unreachable,
	not_configured: m.assistant_failed_not_configured,
	model_unavailable: m.assistant_failed_model_unavailable,
	response_unusable: m.assistant_failed_response_unusable,
	response_truncated: m.assistant_failed_response_truncated,
	busy: m.assistant_error_busy,
	model_mismatch: m.assistant_failed_model_mismatch,
	model_unidentified: m.assistant_failed_model_unidentified,
	model_remote: m.assistant_failed_model_remote,
	halted: m.assistant_failed_halted,
	key_refused: m.assistant_failed_key_refused,
	request_refused: m.assistant_failed_request_refused
};

/** Why there is no sentence, and whether asking again can help. Null for what is not a failure. */
export function failureOf(outcome: Outcome): { text: string; again: boolean } | null {
	const again = (text: string) => ({ text, again: true });
	const settled = (text: string) => ({ text, again: false });
	switch (outcome.kind) {
		case 'text':
		case 'withheld':
		case 'stopped':
		case 'cancelled':
		case 'ask':
			return null;
		case 'failed':
			return again(MODEL[outcome.code]());
		case 'busy':
			return again(m.assistant_error_busy());
		case 'quota_reached':
			return settled(m.assistant_error_quota());
		case 'too_fast':
			return again(m.assistant_error_too_fast({ seconds: outcome.seconds }));
		case 'invalid':
			return settled(m.assistant_error_invalid());
		case 'off':
			return settled(m.assistant_error_off());
		case 'disabled':
			return settled(m.assistant_error_disabled());
		case 'error':
			return again(m.assistant_error_internal());
		case 'lost':
			return again(m.assistant_error_lost());
	}
}
