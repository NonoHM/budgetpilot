// Relative-import safe and free of `$lib` at run time: `dedupeRecompute.ts` reads this under plain Node.
import type { Locale } from '$lib/paraglide/runtime';

/**
 * What a fee's own row is called (#1659), in the member's language. The merchant is in the row's
 * notes and the bank is nowhere, because rules match on the label: a rule filing « To Alice » or
 * « Revolut » as a transfer would take the fee out of spending.
 *
 * Not in the message catalogue, because the deduplication key reads the label back from the stored
 * row. A wording that has shipped stays recognised for ever: to change one, keep the old text in
 * `isBankFeeLabel`, or the next import of the same statement stores its fees a second time.
 */
export const BANK_FEE_LABELS: Record<Locale, string> = {
	en: 'Bank fee',
	fr: 'Frais bancaires'
};

/** The one spelling every language keys as. The French one, so a French row's key is its own label. */
export const BANK_FEE_KEY = BANK_FEE_LABELS.fr.toLowerCase();

const FOLDED_LABELS = new Set(Object.values(BANK_FEE_LABELS).map((label) => label.toLowerCase()));

/** Takes the label folded, as the key holds it. */
export function isBankFeeLabel(foldedLabel: string): boolean {
	return FOLDED_LABELS.has(foldedLabel);
}
