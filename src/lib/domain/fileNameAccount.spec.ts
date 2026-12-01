import { describe, expect, it } from 'vitest';
import { accountsNamedByFileName } from './fileNameAccount';

/**
 * #1208: the file name as evidence about the account. Each case names the two states it separates.
 */
const LIVRET = { id: 'livret', name: 'Livret A' };
const JOINT = { id: 'joint', name: 'Compte joint' };
const COURANT = { id: 'courant', name: 'Compte courant' };
const accounts = [LIVRET, JOINT, COURANT];

describe('accountsNamedByFileName', () => {
	it('matches an account whose words appear in the stem, whatever the separators', () => {
		expect(accountsNamedByFileName('releve_livret-a_2026-03.csv', accounts)).toEqual(['livret']);
	});

	it('folds case and accents on both sides', () => {
		expect(
			accountsNamedByFileName('COMPTE JOINT mars.csv', [{ id: 'j', name: 'Compte Jöint' }])
		).toEqual(['j']);
	});

	it('requires the words to be contiguous, not merely present', () => {
		// "compte" and "joint" both occur, apart: not the account named "Compte joint".
		expect(accountsNamedByFileName('compte-2026-joint.csv', [JOINT])).toEqual([]);
	});

	it('matches whole words only: a name inside a longer word is not named', () => {
		expect(accountsNamedByFileName('livretage-a.csv', [LIVRET])).toEqual([]);
	});

	it('returns every account the stem names, so two matches stay two', () => {
		expect(accountsNamedByFileName('compte joint compte courant.csv', accounts)).toEqual([
			'joint',
			'courant'
		]);
	});

	it('ignores the extension: a name equal to it is not evidence', () => {
		expect(accountsNamedByFileName('export.csv', [{ id: 'c', name: 'CSV' }])).toEqual([]);
	});

	it('never matches a name shorter than three letters or digits', () => {
		// A one-letter name would match any file with that word in it.
		expect(accountsNamedByFileName('releve a.csv', [{ id: 'a', name: 'A' }])).toEqual([]);
		expect(accountsNamedByFileName('releve pea.csv', [{ id: 'p', name: 'PEA' }])).toEqual(['p']);
	});

	it('matches nothing for an empty or missing name', () => {
		expect(accountsNamedByFileName('', accounts)).toEqual([]);
		expect(accountsNamedByFileName(undefined, accounts)).toEqual([]);
	});
});
