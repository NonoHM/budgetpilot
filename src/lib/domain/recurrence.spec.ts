import { describe, expect, it } from 'vitest';
import {
	getSimilarAmountGroups,
	normalizeRecurringLabel,
	normalizeStoredRecurringLabel,
	STORED_LABEL_MAX_CHARS,
	truncateStoredLabel
} from './recurrence';

describe('truncateStoredLabel', () => {
	it('leaves a label intact at the exact bound', () => {
		const label = 'a'.repeat(STORED_LABEL_MAX_CHARS);

		expect(truncateStoredLabel(label)).toBe(label);
	});

	it('truncates a label that is one character too long', () => {
		expect(truncateStoredLabel('a'.repeat(STORED_LABEL_MAX_CHARS + 1))).toBe(
			'a'.repeat(STORED_LABEL_MAX_CHARS)
		);
	});

	/**
	 * The bound counts UTF-16 code units, not code points. MySQL's `varchar(191)` counts code
	 * points, so a code-point cap would look "more correct" — but the backup validator bounds the
	 * same column with zod's `.max(191)`, which counts code units, so 191 astral characters
	 * (`.length` 382) would be written happily and then refused on the way back in. The UTF-16
	 * bound is the stricter of the two and satisfies both.
	 */
	it('bounds in UTF-16 units, the same units the backup validator counts', () => {
		const astral = '🙂'.repeat(STORED_LABEL_MAX_CHARS);
		expect(astral.length).toBe(STORED_LABEL_MAX_CHARS * 2);

		expect(truncateStoredLabel(astral).length).toBeLessThanOrEqual(STORED_LABEL_MAX_CHARS);
	});

	/** A cut landing inside a surrogate pair would leave a lone high surrogate: a malformed string. */
	it('never cuts in the middle of a surrogate pair', () => {
		// 190 BMP characters then an emoji, so a naive slice at 191 lands inside the pair.
		const label = `${'a'.repeat(STORED_LABEL_MAX_CHARS - 1)}🙂`;
		const truncated = truncateStoredLabel(label);

		expect(truncated).toHaveLength(STORED_LABEL_MAX_CHARS - 1);
		expect(truncated).toBe(truncated.toWellFormed());
		expect(label.slice(0, STORED_LABEL_MAX_CHARS)).not.toBe(
			label.slice(0, STORED_LABEL_MAX_CHARS).toWellFormed()
		);
	});
});

describe('normalizeStoredRecurringLabel', () => {
	it('normalizes the TRUNCATED form, not the full label', () => {
		const label = `Assurance habitation ${'x'.repeat(200)}`;

		expect(normalizeStoredRecurringLabel(label)).toBe(
			normalizeRecurringLabel(truncateStoredLabel(label))
		);
		// The two genuinely differ past the bound — which is the whole reason both sides of the
		// stream-identity fallback have to call this one.
		expect(normalizeStoredRecurringLabel(label)).not.toBe(normalizeRecurringLabel(label));
	});

	it('matches normalizeRecurringLabel below the bound', () => {
		expect(normalizeStoredRecurringLabel('CB ABONNEMENT NETFLIX 0712')).toBe(
			normalizeRecurringLabel('CB ABONNEMENT NETFLIX 0712')
		);
	});
});

describe('getSimilarAmountGroups (#1453): a converted row groups on what the bank said', () => {
	// GBP 1000.00 rent converted at 0.85 then 0.80 reads 1176.47 then 1250.00: 73.53 apart, past
	// the 5 % tolerance, so grouping on the converted amount split one stream in two.
	it('keeps a converted stream together while the rate moves', () => {
		const rent = (amountCents: number) => ({
			amountCents,
			original: { amountCents: 100_000, currency: 'GBP' }
		});
		expect(getSimilarAmountGroups([rent(117_647), rent(125_000)])).toHaveLength(1);
	});

	// Equal originals in two currencies are two prices, never one stream.
	it('never groups two currencies together', () => {
		const groups = getSimilarAmountGroups([
			{ amountCents: 1_000, original: { amountCents: 1_000, currency: 'GBP' } },
			{ amountCents: 1_000 }
		]);
		expect(groups).toHaveLength(2);
	});
});
