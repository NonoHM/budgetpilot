import { describe, expect, it } from 'vitest';
import { listFilterTexts, type ListFilters } from './listFilters';

const none: ListFilters = {
	q: '',
	qMode: 'contains',
	type: 'all',
	category: '',
	from: '',
	to: '',
	importBatchId: '',
	ids: '',
	split: 'all'
};
const today = '2026-12-28';
const texts = (filters: Partial<ListFilters>, names = {}, invalidPeriod = false) =>
	listFilterTexts({ ...none, ...filters }, { todayIso: today, invalidPeriod, ...names }).map((t) =>
		t.replace(/[\u2009\u202f\u00a0]/g, ' ')
	);

describe('listFilterTexts', () => {
	it('says nothing of a list with no filter', () => {
		expect(texts({})).toEqual([]);
	});

	it('tells a regular expression from plain text', () => {
		expect(texts({ q: 'caf.', qMode: 'regex' })).toEqual(['Recherche : « caf. » (Regex)']);
	});

	it('names every filter in force, once', () => {
		expect(
			texts(
				{
					q: 'carrefour',
					type: 'expense',
					category: 'Alimentation',
					from: '2026-10-01',
					to: '2026-12-27',
					split: 'unsplit',
					ids: 'a,b',
					importBatchId: 'batch'
				},
				{ category: 'Courses', account: 'Compte joint', tag: 'Vacances' }
			)
		).toEqual([
			'Dépenses',
			'1 oct. – 27 déc. 2026',
			'Courses',
			'Compte joint',
			'Étiquette : Vacances',
			'Non répartie',
			'Recherche : « carrefour »',
			'Lien suivi'
		]);
	});

	it.each([
		[{ type: 'income' }, 'Revenus'],
		[{ type: 'classify' }, 'À classer'],
		[{ split: 'split' }, 'Répartie'],
		[{ ids: 'a' }, 'Lien suivi'],
		[{ importBatchId: 'batch' }, 'Lien suivi'],
		[{ from: '2026-12-05' }, 'depuis le 5 déc. 2026'],
		[{ to: '2026-12-05' }, "jusqu'au 5 déc. 2026"],
		// The floor is the start the all-time shortcut writes, never a date to show.
		[{ from: '1000-01-01', to: '2026-12-05' }, "jusqu'au 5 déc. 2026"],
		[{ from: '1000-01-01', to: today }, 'Toujours']
	])('%o', (filters, text) => {
		expect(texts(filters)).toEqual([text]);
	});

	it('survives a period the address garbled', () => {
		expect(texts({ from: 'abc', to: '2026-13-45' }, {}, true)).toEqual([
			'Période : saisie invalide'
		]);
	});
});
