import { describe, expect, it } from 'vitest';
import { phraseWords } from '$lib/navigation/phraseWords';
import { buildTransactionsHref } from '../../routes/transactions/hrefs';
import {
	MAX_PHRASE_WORDS,
	phraseQuery,
	phraseVocabulary,
	readPhrase,
	type PhraseNames
} from './searchPhrase';

/** The day every reading below is made on: a Wednesday. */
const TODAY = '2026-12-30';
const NOVEMBER = 'from=2026-11-01&to=2026-11-30';

const named = (...names: string[]) => names.map((name) => ({ id: `id-${name}`, name }));
const NAMES: PhraseNames = {
	categories: named(
		'Alimentation',
		'Restauration',
		'Logement',
		'Loisirs & sorties',
		'Vacances',
		'Santé',
		'uncategorized'
	),
	accounts: named('Livret A', 'Compte joint', 'Compte courant'),
	tags: named('Vacances', 'Maïa', 'Rénovation cuisine')
};

function readings(query: string, today = TODAY, names = NAMES): string[] {
	return readPhrase(query, phraseVocabulary(names, phraseWords()), today).map((reading) =>
		decodeURIComponent(phraseQuery(reading).replaceAll('+', ' '))
	);
}

describe('what a phrase means, in French and in English', () => {
	it.each([
		// A name and a month, in either order, with the small words left out.
		['restauration novembre', `category=Restauration&${NOVEMBER}`],
		['novembre restauration', `category=Restauration&${NOVEMBER}`],
		['mes dépenses de restauration en novembre', `category=Restauration&${NOVEMBER}&type=expense`],
		['RESTAURATION NOVEMBRE', `category=Restauration&${NOVEMBER}`],
		['loisirs et sorties novembre', `category=Loisirs & sorties&${NOVEMBER}`],
		// An everyday word for a category this member never renamed, in either language.
		['courses novembre', `category=Alimentation&${NOVEMBER}`],
		['groceries november', `category=Alimentation&${NOVEMBER}`],
		['resto novembre', `category=Restauration&${NOVEMBER}`],
		['loyer novembre', `category=Logement&${NOVEMBER}`],
		// Accounts, tags, types.
		['livret a novembre', `${NOVEMBER}&account=id-Livret A`],
		['joint novembre', `${NOVEMBER}&account=id-Compte joint`],
		['maia novembre', `${NOVEMBER}&tag=id-Maïa`],
		['revenus 2025', 'from=2025-01-01&to=2025-12-31&type=income'],
		['income 2025', 'from=2025-01-01&to=2025-12-31&type=income'],
		['à classer novembre', `${NOVEMBER}&type=classify`],
		['non catégorisé novembre', `category=uncategorized&${NOVEMBER}`],
		// The other words are looked for in the labels, as they were typed.
		['lidl novembre', `q=lidl&${NOVEMBER}`],
		['lidl novembre gare', `q=lidl gare&${NOVEMBER}`],
		['restauration café du port novembre', `q=café du port&category=Restauration&${NOVEMBER}`]
	])('%s', (query, expected) => {
		expect(readings(query)).toEqual([expected]);
	});
});

describe('periods', () => {
	it.each([
		['novembre', '2026-11-01', '2026-11-30'],
		['décembre', '2026-12-01', '2026-12-31'],
		['novembre 2024', '2024-11-01', '2024-11-30'],
		['february 2024', '2024-02-01', '2024-02-29'],
		['2025', '2025-01-01', '2025-12-31'],
		['ce mois-ci', '2026-12-01', '2026-12-31'],
		['le mois dernier', '2026-11-01', '2026-11-30'],
		['last month', '2026-11-01', '2026-11-30'],
		["l'année dernière", '2025-01-01', '2025-12-31'],
		['this year', '2026-01-01', '2026-12-31'],
		['ce trimestre', '2026-10-01', '2026-12-31'],
		['trimestre dernier', '2026-07-01', '2026-09-30'],
		['cette semaine', '2026-12-28', '2027-01-03'],
		['last week', '2026-12-21', '2026-12-27'],
		["aujourd'hui", '2026-12-30', '2026-12-30'],
		['hier', '2026-12-29', '2026-12-29'],
		['30 derniers jours', '2026-12-01', '2026-12-30'],
		['last 7 days', '2026-12-24', '2026-12-30'],
		['2 dernières semaines', '2026-12-17', '2026-12-30'],
		['12 derniers mois', '2026-01-01', '2026-12-30'],
		['de janvier à mars', '2026-01-01', '2026-03-31'],
		['janvier-mars 2025', '2025-01-01', '2025-03-31'],
		['from november to february', '2025-11-01', '2026-02-28'],
		['depuis septembre', '2026-09-01', '2026-12-30'],
		['since 2025', '2025-01-01', '2026-12-30'],
		['depuis hier', '2026-12-29', '2026-12-30'],
		['since last month', '2026-11-01', '2026-12-30'],
		["de septembre à aujourd'hui", '2026-09-01', '2026-12-30'],
		["jusqu'à mars", '2026-01-01', '2026-03-31'],
		['until march 2025', '2025-01-01', '2025-03-31'],
		['à mars', '2026-03-01', '2026-03-31'],
		['novembre dernier', '2026-11-01', '2026-11-30'],
		['last november', '2026-11-01', '2026-11-30'],
		['past month', '2026-11-01', '2026-11-30'],
		['la dernière semaine', '2026-12-21', '2026-12-27'],
		['novembre 2025 à février', '2025-11-01', '2026-02-28'],
		['2024 à 2025', '2024-01-01', '2025-12-31']
	])('%s', (query, from, to) => {
		expect(readings(query)).toEqual([`from=${from}&to=${to}`]);
	});

	it('takes the latest month that has started, whatever the day', () => {
		expect(readings('novembre', '2027-01-05')).toEqual([NOVEMBER]);
		expect(readings('janvier', '2027-01-01')).toEqual(['from=2027-01-01&to=2027-01-31']);
	});

	it('starts a week on Monday, on a Sunday too', () => {
		expect(readings('cette semaine', '2027-01-03')).toEqual(['from=2026-12-28&to=2027-01-03']);
	});
});

describe('slips and words half typed', () => {
	it.each([
		['restauration novmebre', `category=Restauration&${NOVEMBER}`],
		// The small word belongs to the period it begins.
		['restauration cette sem', 'category=Restauration&from=2026-12-28&to=2027-01-03'],
		['restauration 30 j', 'category=Restauration&from=2026-12-01&to=2026-12-30']
	])('%s', (query, expected) => {
		expect(readings(query)).toEqual([expected]);
	});

	it.each([
		['restauraton', 'Restauration'],
		['alimantation', 'Alimentation'],
		['alimantatiom', 'Alimentation'],
		['restau', 'Restauration'],
		// Real words, close to a name or an everyday word: only the second reading is right.
		['restaurations', 'Restauration'],
		['maisons', 'Logement']
	])('%s is a guess, so it comes as a text too', (word, category) => {
		expect(readings(`${word} nov`)).toEqual([
			`category=${category}&${NOVEMBER}`,
			`q=${word}&${NOVEMBER}`
		]);
	});

	it.each([
		// One letter away from « loyer », « loisirs » and « semaine »: too short, another first
		// letter, and only a part of « semaine dernière ».
		['loyen novembre', `q=loyen&${NOVEMBER}`],
		['moisirs novembre', `q=moisirs&${NOVEMBER}`],
		['semainr novembre', `q=semainr&${NOVEMBER}`],
		// « semaine en cours » is not read from its middle.
		['restauration en c', 'q=c&category=Restauration']
	])('leaves %s in the text', (query, expected) => {
		expect(readings(query)).toEqual([expected]);
	});

	it('half a fixed word means nothing before the end of the phrase', () => {
		expect(readings('30 jo lidl')).toEqual([]);
	});

	it('a small word names nothing by itself', () => {
		const names = { ...NAMES, tags: named('Comptes') };
		expect(readings('compte novembre', TODAY, names)).toEqual([NOVEMBER]);
	});

	it('gives both months that « jui » begins', () => {
		expect(readings('restauration jui')).toEqual([
			'category=Restauration&from=2026-06-01&to=2026-06-30',
			'category=Restauration&from=2026-07-01&to=2026-07-31'
		]);
	});

	it('ends a range at both of them', () => {
		expect(readings('janvier à jui')).toEqual([
			'from=2026-01-01&to=2026-06-30',
			'from=2026-01-01&to=2026-07-31'
		]);
	});

	it.each(['foyer', 'mar', 'abc', 'dep'])('does not guess from %s alone', (query) => {
		expect(readings(query)).toEqual([]);
	});
});

describe('an ambiguous word', () => {
	it('gives one reading for each meaning', () => {
		expect(readings('vacances novembre')).toEqual([
			`category=Vacances&${NOVEMBER}`,
			`${NOVEMBER}&tag=id-Vacances`
		]);
	});

	it('an exact name goes before an everyday word, and leaves out a beginning', () => {
		const names = { ...NAMES, tags: named('Courses', 'Courses de Noël') };
		expect(readings('courses novembre', TODAY, names)).toEqual([
			`${NOVEMBER}&tag=id-Courses`,
			`category=Alimentation&${NOVEMBER}`
		]);
	});

	it('puts first the reading that uses the most words', () => {
		expect(readings('vacances restauration')).toEqual([
			'category=Restauration&tag=id-Vacances',
			'q=restauration&category=Vacances'
		]);
	});

	it('keeps a second word of the same kind in the text', () => {
		expect(readings('restauration logement')).toEqual(['q=logement&category=Restauration']);
	});
});

describe('nothing understood', () => {
	it.each(['', '   ', 'le zinc', 'de la', '🎁', '12', 'carrefour city', '((((', '99999'])(
		'%j',
		(query) => {
			expect(readings(query)).toEqual([]);
		}
	);

	it('reads no more words than the cap, and refuses the whole phrase past it', () => {
		const words = (count: number) => ['novembre', ...Array(count - 1).fill('lidl')].join(' ');
		expect(readings(words(MAX_PHRASE_WORDS))).toHaveLength(1);
		expect(readings(words(MAX_PHRASE_WORDS + 1))).toEqual([]);
	});
});

it('spells the address as Transactions does', () => {
	const [reading] = readPhrase(
		'dépenses restauration livret a maia lidl novembre',
		phraseVocabulary(NAMES, phraseWords()),
		TODAY
	);
	const filters = {
		q: 'lidl',
		sort: '',
		qMode: 'contains',
		type: 'expense',
		category: 'Restauration',
		from: '2026-11-01',
		to: '2026-11-30',
		importBatchId: '',
		ids: '',
		tag: 'id-Maïa',
		split: 'all',
		account: 'id-Livret A'
	};
	expect(`/transactions?${phraseQuery(reading)}`).toBe(
		buildTransactionsHref(filters, {}, { keepIds: false })
	);
});

it('reads a phrase among 10,000 names within the time of a key press', () => {
	const names = {
		...NAMES,
		tags: named(...Array.from({ length: 10_000 }, (_, i) => `Projet numéro ${i} maison`))
	};
	const vocabulary = phraseVocabulary(names, phraseWords());
	const phrase = 'restauraton projte maisno inconnu truc machin bidule chose novmebre 2025';
	const start = performance.now();
	readPhrase(phrase, vocabulary, TODAY);
	// Measured at a few tens of milliseconds; the limit leaves room for a slow runner.
	expect(performance.now() - start).toBeLessThan(500);
});
