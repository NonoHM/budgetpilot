import { describe, expect, it } from 'vitest';
import { suggestRules, type SuggestionMemberRow } from './ruleSuggestions';

const filed = (label: string, category: string): SuggestionMemberRow => ({
	label,
	category,
	categoryKey: category.toLowerCase()
});

const none = { ruleTexts: [], dismissed: [], pinnedRows: [], isValidText: () => true };

describe('suggestRules (#1521)', () => {
	it('proposes a text the member filed twice alike, with the open rows it would file', () => {
		expect(
			suggestRules({
				...none,
				memberRows: [
					filed('CB CARREFOUR 12/03', 'Courses'),
					filed('CB CARREFOUR 02/02', 'Courses')
				],
				openLabels: ['CB CARREFOUR 01/01', 'cb carrefour 05/01', 'CB CINEMA 03/03']
			})
		).toEqual([
			{ matchText: 'cb carrefour', category: 'Courses', categoryKey: 'courses', count: 2 }
		]);
	});

	// A single correction is the transaction panel's offer; the inbox waits for a habit.
	it('waits for a second member row', () => {
		expect(
			suggestRules({
				...none,
				memberRows: [filed('CB CARREFOUR 12/03', 'Courses')],
				openLabels: ['CB CARREFOUR 01/01']
			})
		).toEqual([]);
	});

	// Separates « every member row containing the text » from « rows with the same text »: the
	// market row has a longer text of its own, and a rule on « cb carrefour » would still file it.
	it('refuses a text the member filed under two categories', () => {
		expect(
			suggestRules({
				...none,
				memberRows: [
					filed('CB CARREFOUR 12/03', 'Courses'),
					filed('CB CARREFOUR 02/02', 'Courses'),
					filed('CB CARREFOUR MARKET 01/02', 'Loisirs')
				],
				openLabels: ['CB CARREFOUR 01/01']
			}).map((s) => s.matchText)
		).not.toContain('cb carrefour');
	});

	it('skips a text an existing rule already holds, enabled or not, whatever its case', () => {
		expect(
			suggestRules({
				...none,
				ruleTexts: ['  CB   Carrefour '],
				memberRows: [
					filed('CB CARREFOUR 12/03', 'Courses'),
					filed('CB CARREFOUR 02/02', 'Courses')
				],
				openLabels: ['CB CARREFOUR 01/01']
			})
		).toEqual([]);
	});

	it('hides a dismissed text, and only that text', () => {
		const input = {
			...none,
			memberRows: [filed('CB CARREFOUR 12/03', 'Courses'), filed('CB CARREFOUR 02/02', 'Courses')],
			openLabels: ['CB CARREFOUR 01/01']
		};
		expect(suggestRules({ ...input, dismissed: ['cb carrefour'] })).toEqual([]);
		expect(suggestRules({ ...input, dismissed: ['carrefour'] })).toHaveLength(1);
	});

	// A pin the member set before #1013 reads as unknown, an accepted proposal as not the member's:
	// either still says the text was filed elsewhere (contradiction pass, F1).
	it('refuses a text any other pinned row files under another category', () => {
		expect(
			suggestRules({
				...none,
				memberRows: [
					filed('CB CARREFOUR 12/03', 'Courses'),
					filed('CB CARREFOUR 02/02', 'Courses')
				],
				pinnedRows: [
					{ label: 'CB CARREFOUR 12/03', categoryKey: 'courses' },
					{ label: 'CB CARREFOUR 01/01/2024', categoryKey: 'maison' }
				],
				openLabels: ['CB CARREFOUR 01/01']
			})
		).toEqual([]);
	});

	// `ruleMatchText` keeps « amazon>prime », which the rule parser refuses (contradiction pass, F4).
	it('skips a text the parser refuses', () => {
		expect(
			suggestRules({
				...none,
				isValidText: (text) => !text.includes('>'),
				memberRows: [filed('PAY AMAZON>PRIME', 'Loisirs'), filed('PAY AMAZON>PRIME', 'Loisirs')],
				openLabels: ['PAY AMAZON>PRIME']
			})
		).toEqual([]);
	});

	it('proposes nothing when no open row contains the text', () => {
		expect(
			suggestRules({
				...none,
				memberRows: [
					filed('CB CARREFOUR 12/03', 'Courses'),
					filed('CB CARREFOUR 02/02', 'Courses')
				],
				openLabels: ['CB CINEMA 03/03']
			})
		).toEqual([]);
	});

	it('lists the largest groups first, at most five', () => {
		const names = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot'];
		const memberRows = names.flatMap((name) => [
			filed(`${name} shop`, 'Courses'),
			filed(`${name} shop`, 'Courses')
		]);
		const openLabels = names.flatMap((name, i) =>
			Array.from({ length: i + 1 }, () => `${name} shop`)
		);
		const suggested = suggestRules({ ...none, memberRows, openLabels });
		expect(suggested.map((s) => [s.matchText, s.count])).toEqual([
			['foxtrot shop', 6],
			['echo shop', 5],
			['delta shop', 4],
			['charlie shop', 3],
			['bravo shop', 2]
		]);
	});

	// Security review: only the most repeated texts are scanned, and a dismissed one takes no slot.
	it('scans the most repeated texts only, after dropping dismissed ones', () => {
		const names = Array.from(
			{ length: 60 },
			(_, i) =>
				`shop ${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}x`
		);
		const memberRows = names.flatMap((name, i) =>
			Array.from({ length: i < 59 ? 3 : 2 }, () => filed(name, 'Courses'))
		);
		const openLabels = [names[59]];
		expect(suggestRules({ ...none, memberRows, openLabels })).toEqual([]);
		expect(
			suggestRules({ ...none, memberRows, openLabels, dismissed: names.slice(0, 10) })
		).toHaveLength(1);
	});
});
