import { describe, expect, it } from 'vitest';
import { buildHistoryIndex, historyKey, suggestFromHistory } from './historySuggestion';

const day = (n: number) => new Date(Date.UTC(2026, 0, n));
const row = (label: string, category: string, n: number) => ({
	label,
	category,
	date: day(n)
});

describe('historyKey', () => {
	it('drops the tokens that carry a digit, so a date suffix does not split one merchant', () => {
		expect(historyKey('CB BOULANGERIE DUPONT 12/03')).toBe(
			historyKey('CB Boulangérie Dupont 04/05')
		);
		expect(historyKey('CB BOULANGERIE DUPONT 12/03')).toBe('cb boulangerie dupont');
	});

	it('keeps two merchants apart when only their words differ', () => {
		expect(historyKey('CB EPICERIE VALOMI 01/02')).not.toBe(historyKey('CB EPICERIE RENTU 01/02'));
	});

	it('is empty for a label made only of digits, which then never suggests', () => {
		expect(historyKey('12/03 4521')).toBe('');
		const index = buildHistoryIndex([row('12/03 4521', 'food', 1)]);
		expect(suggestFromHistory(index, '12/03 4521')).toBeNull();
	});
});

describe('suggestFromHistory', () => {
	it('suggests the category of the one earlier row of the same merchant', () => {
		const index = buildHistoryIndex([row('CB PRIMEUR LOMI 02/01', 'food', 2)]);
		expect(suggestFromHistory(index, 'CB PRIMEUR LOMI 09/01')).toBe('food');
	});

	it('suggests nothing for a merchant the member never categorized', () => {
		const index = buildHistoryIndex([row('CB PRIMEUR LOMI 02/01', 'food', 2)]);
		expect(suggestFromHistory(index, 'CB CINEMA ZUPEL 09/01')).toBeNull();
	});

	// #1521, YNAB's « two of the three most recent »: one stray correction keeps the proposal, a
	// second agreeing one moves it. Separates the sticky rule from « latest wins » (first case) and
	// from a share floor over a long window (second case, 2 of 3 is well under 0.9 of 10).
	it('keeps its proposal after one stray correction and moves on the second agreeing one', () => {
		const settled = Array.from({ length: 6 }, (_, i) =>
			row('VIR SEPA ATELIERS MIRE', 'income', 1 + i)
		);
		const stray = [...settled, row('VIR SEPA ATELIERS MIRE', 'savings', 20)];
		expect(suggestFromHistory(buildHistoryIndex(stray), 'VIR SEPA ATELIERS MIRE')).toBe('income');
		const moved = [...stray, row('VIR SEPA ATELIERS MIRE', 'savings', 21)];
		expect(suggestFromHistory(buildHistoryIndex(moved), 'VIR SEPA ATELIERS MIRE')).toBe('savings');
	});

	// The last three disagree pairwise: nothing is proposed rather than an older category, because
	// a generic key (« VIR SEPA » plus a reference) shared by several merchants looks exactly like
	// this, and « Accept all » writes proposals in bulk. Separates « 2 of the last 3 » from a
	// sticky « keep the previous default ».
	it('proposes nothing when the last three all disagree', () => {
		const rows = [
			row('CB PRIMEUR LOMI', 'food', 1),
			row('CB PRIMEUR LOMI', 'food', 2),
			row('CB PRIMEUR LOMI', 'leisure', 3),
			row('CB PRIMEUR LOMI', 'gifts', 4)
		];
		expect(suggestFromHistory(buildHistoryIndex(rows), 'CB PRIMEUR LOMI')).toBeNull();
	});

	it('proposes nothing from two rows that disagree', () => {
		const rows = [row('CB PRIMEUR LOMI', 'food', 1), row('CB PRIMEUR LOMI', 'leisure', 2)];
		expect(suggestFromHistory(buildHistoryIndex(rows), 'CB PRIMEUR LOMI')).toBeNull();
	});

	// Separates a window over the LATEST rows from one over the first rows read or over all rows:
	// the member moved this merchant from leisure to subscriptions, and the ten latest agree.
	it('reads only the latest rows, so a member who changed their mind is followed', () => {
		const rows = [
			...Array.from({ length: 10 }, (_, i) =>
				row('PRLV SEPA STUDIO NEVA', 'subscriptions', 20 + i)
			),
			...Array.from({ length: 10 }, (_, i) => row('PRLV SEPA STUDIO NEVA', 'leisure', 1 + i))
		];
		expect(suggestFromHistory(buildHistoryIndex(rows), 'PRLV SEPA STUDIO NEVA')).toBe(
			'subscriptions'
		);
		expect(
			suggestFromHistory(buildHistoryIndex([...rows].reverse()), 'PRLV SEPA STUDIO NEVA')
		).toBe('subscriptions');
	});
});
