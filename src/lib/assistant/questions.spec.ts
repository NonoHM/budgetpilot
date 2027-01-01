import { describe, expect, it } from 'vitest';
import { looksLikeQuestion, nextQuestions, starters } from './questions';
import type { VisualKind } from './visual';

describe('what is typed in the search', () => {
	it.each([
		'Combien de restaurants',
		'où part l’argent',
		'Quelles dépenses ce mois-ci',
		'How much did I spend',
		'rent?',
		'est-ce que le compte tient'
	])('« %s » is a question', (text) => expect(looksLikeQuestion(text)).toBe(true));
	it.each(['', 'loyer', 'restaurants juillet', 'Commentaire', 'Candy shop', 'Islande', 'Isabelle'])(
		'« %s » is not',
		(text) => expect(looksLikeQuestion(text)).toBe(false)
	);
});

describe('the questions offered', () => {
	const KINDS = (
		['figure', 'split', 'months', 'cash', 'compare', 'list', 'budget', 'budgets'] as VisualKind[]
	).concat(['bills', 'subs', 'forecast', 'networth', 'goal', 'none']);
	it.each([undefined, ...KINDS])('after %s: two, never the ones already asked', (kind) => {
		const [first, second] = nextQuestions(kind, []);
		expect(second).toBeTruthy();
		expect(nextQuestions(kind, [first])).not.toContain(first);
		expect(nextQuestions(kind, [first])).toHaveLength(2);
	});
	it('starts with three', () => expect(new Set(starters()).size).toBe(3));
});
