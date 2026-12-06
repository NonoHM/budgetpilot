import { describe, expect, it } from 'vitest';
import { normalizeForMatch } from './normalize';
import { ruleMatchText } from './ruleFromCorrection';

describe('ruleMatchText', () => {
	// Separates « the first run of words » from « every word of the label »: a rule's text is a
	// contains-match on the folded label, so a word after a date would never be contiguous with
	// the merchant in the next row.
	it('stops at the first token carrying a digit', () => {
		expect(ruleMatchText('CB CARREFOUR 12/03 PARIS')).toBe('cb carrefour');
	});

	// Separates « the longest run » from « the first run »: the first would be the bare prefix,
	// which a contains-match finds in every card payment.
	it('takes the longest run, never a bare prefix before a date', () => {
		expect(ruleMatchText('CB 12/03 CARREFOUR')).toBe('carrefour');
	});

	it('is empty when the only run is under four characters', () => {
		expect(ruleMatchText('CB 12/03 SAS 0042')).toBe('');
	});

	it('folds case and accents the way the rule matcher does', () => {
		expect(ruleMatchText('PRLV Boulangérie Dupont REF123')).toBe('prlv boulangerie dupont');
	});

	it('skips leading digits and punctuation', () => {
		expect(ruleMatchText('  12/03 * Studio Neva')).toBe('studio neva');
	});

	it('stops at a gap wider than one space, which the rule parser would collapse', () => {
		expect(ruleMatchText('Restaurant  du Port')).toBe('restaurant');
	});

	it('is empty when the label carries no word', () => {
		expect(ruleMatchText('12/03 4521')).toBe('');
	});

	// The cap is the rule field's own limit, so the offer can never build a rule the parser refuses.
	it('caps at 80 characters on a word boundary', () => {
		const text = ruleMatchText(Array.from({ length: 30 }, () => 'abcdef').join(' '));
		expect(text.length).toBeLessThanOrEqual(80);
		expect(text.endsWith('abcdef')).toBe(true);
	});

	// The text must match the very label it came from, or the rule would not file the row it
	// was offered on.
	it('produces a text the label contains once folded', () => {
		for (const label of ['CB CARREFOUR 12/03 PARIS', 'VIR SEPA Ateliers-Mire', 'Café du Port']) {
			const text = ruleMatchText(label);
			expect(text.length).toBeGreaterThan(0);
			expect(normalizeForMatch(label).includes(text)).toBe(true);
			// The rule parser collapses whitespace: a text it would rewrite no longer matches.
			expect(text).toBe(text.trim().replace(/\s+/g, ' '));
		}
	});
});
