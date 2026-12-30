import { amountsHidden } from '$lib/money/amountsHidden.svelte';
import { HIDDEN_AMOUNT } from '$lib/money/display';

/** The member's own name, email or date of birth, or the four dots while they hide their screen. */
export function shownIdentity(text: string): string {
	return amountsHidden() ? HIDDEN_AMOUNT : text;
}
