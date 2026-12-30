import { describe, expect, it } from 'vitest';
import { rankAll, rankMatch } from './search';

describe('rankMatch', () => {
	it.each([
		['the start of the label', 'mot', 'Mot de passe', '', 0],
		['the whole query from the start', 'mot de p', 'Mot de passe', '', 0],
		['a later word', 'passe', 'Mot de passe', '', 1],
		['a word after an apostrophe', 'epargne', "Compte d'épargne", '', 1],
		['the middle of a word', 'asse', 'Mot de passe', '', 2],
		['a keyword', 'mdp', 'Mot de passe', 'mdp code', 3],
		['words in any order', 'passe mot', 'Mot de passe', '', 1],
		['a label and a keyword together', 'mot mdp', 'Mot de passe', 'mdp', 3],
		['accents and case aside', 'ÉCHEANCES', 'Échéances', '', 0]
	] as const)('finds %s', (_name, query, label, keywords, rank) => {
		expect(rankMatch(query, label, keywords)).toBe(rank);
	});

	it.each([
		['one word missing', 'mot secret', 'Mot de passe', 'mdp'],
		['the inside of a keyword', 'dp', 'Compte', 'mdp'],
		['an empty query', '  ', 'Compte', ''],
		['an empty query against no keyword', '', '', '']
	])('does not find %s', (_name, query, label, keywords) => {
		expect(rankMatch(query, label, keywords)).toBeNull();
	});
});

describe('rankAll', () => {
	const read = (label: string) => ({ label });

	it('puts the best first, keeps the order between equals, and stops at the limit', () => {
		const names = ['Grand resto', 'Presto', 'Restaurant', 'Resto midi', 'Loyer'];
		expect(rankAll('rest', names, read, 3)).toEqual({
			items: ['Restaurant', 'Resto midi', 'Grand resto'],
			best: 0
		});
	});

	it('is null when nothing answers', () => {
		expect(rankAll('zzz', ['Loyer'], read, 3)).toBeNull();
	});
});
