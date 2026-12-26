import { describe, expect, it } from 'vitest';
import { cleanPayee } from './payee';

// Every label below is synthetic: the SHAPES follow French and English bank exports, the merchants
// are public brands and no row comes from a real statement (AGENTS.md « Never publish anything
// derived from a real statement »).

describe('cleanPayee name', () => {
	it.each([
		// French card payments: prefix, store number, city, date
		['CB CARREFOUR 1234 PARIS 03/12', 'Carrefour'],
		['CARTE X4512 03/12 MONOPRIX 0567', 'Monoprix'],
		['PAIEMENT PAR CARTE X4512 LIDL 0123 LYON 05/11/25', 'Lidl'],
		['PAIEMENT CB 0312 AMAZON PAYMENTS', 'Amazon Payments'],
		['CB*4821 BOULANGERIE DU PARC 02/12', 'Boulangerie Du Parc'],
		['CB INDIGO00780216', 'Indigo'],
		// French direct debits and transfers: field markers end the name
		[
			'PRLV SEPA EDF CLIENTS PARTICULIERS ECH/031225 ID EMETTEUR/FR12ZZZ123456',
			'Edf Clients Particuliers'
		],
		['PRELEVEMENT SEPA FREE MOBILE REF 8812345', 'Free Mobile'],
		['VIR SEPA RECU /DE ACME SAS /MOTIF SALAIRE NOVEMBRE', 'Acme Sas'],
		['VIR INST DE PAUL MERCIER', 'Paul Mercier'],
		['VIREMENT EMIS VERS LOYER MARS', 'Loyer Mars'],
		['RETRAIT DAB 03/12 PARIS 15', 'Paris'],
		// English formats
		['CARD PAYMENT TO TESCO STORES 3021 ON 03/12', 'Tesco Stores'],
		['DIRECT DEBIT TO BRITISH GAS', 'British Gas'],
		['CONTACTLESS PAYMENT PRET A MANGER 0412', 'Pret A Manger'],
		['POS PURCHASE STARBUCKS #12345 SEATTLE WA', 'Starbucks'],
		['FASTER PAYMENT TO PAUL MERCIER REF RENT', 'Paul Mercier'],
		// Formats a contradiction pass found falling through (synthetic, shapes only)
		['FACTURE CARTE DU 120326 MONOPRIX PARIS CARTE 4974XXXXXXXX1234', 'Monoprix Paris'],
		['PRELEVEMENT EUROPEEN 1234567 DE: FREE MOBILE', 'Free Mobile'],
		['VIR RECU 1234567890 DE: PAUL MERCIER', 'Paul Mercier'],
		['CARTE X1234 REMBT 12/03 AMAZON', 'Amazon'],
		['ACHAT CB MONOPRIX 12.03.26', 'Monoprix'],
		['PURCHASE AUTHORIZED ON 03/12 STARBUCKS STORE 12345', 'Starbucks Store'],
		['CHECKCARD 0312 STARBUCKS', 'Starbucks'],
		// A mixed-case label is kept as written once cleaned
		['CB Le Petit Café 03/12', 'Le Petit Café'],
		// Title case keeps the joint of a compound
		['CB MARKS&SPENCER 0412', 'Marks&Spencer'],
		// A reference glued to its marker after the name stays out of it
		['PRLV SEPA EDF REF12345', 'Edf'],
		// So does an account number glued to its country code
		['VIR SEPA RECU /DE PAUL MERCIER FR7630006000011234567890189', 'Paul Mercier'],
		// A reference the detail masks is cut, so the heading cannot show it
		['VIR SEPA ACME AB12CD34EF', 'Acme']
	])('%s -> %s', (label, name) => {
		expect(cleanPayee(label).name).toBe(name);
	});

	it.each([
		['CB 03/12', ''],
		['PRLV SEPA', ''],
		['   ', ''],
		['1234', ''],
		['CB - 03/12', '']
	])('returns an empty name when cleaning leaves nothing: %j', (label, name) => {
		expect(cleanPayee(label).name).toBe(name);
	});

	it('keeps a plain label that has nothing to strip byte for byte', () => {
		expect(cleanPayee('Netflix').name).toBe('Netflix');
	});
});

describe('cleanPayee key', () => {
	it('is the same for two stores of one merchant', () => {
		expect(cleanPayee('CB CARREFOUR 1234 PARIS 03/12').key).toBe(
			cleanPayee('CB CARREFOUR 0567 LYON 28/11').key
		);
	});

	it('is the same across payment kinds and case', () => {
		expect(cleanPayee('PRLV SEPA Free Mobile').key).toBe(cleanPayee('CB FREE MOBILE 0312').key);
	});

	it('differs for two merchants that share a prefix', () => {
		expect(cleanPayee('CB CARREFOUR 1234').key).not.toBe(
			cleanPayee('CB CARREFOUR MARKET 1234').key
		);
	});

	it('folds accents and punctuation the way normalizeForMatch does', () => {
		expect(cleanPayee('CB CAFÉ-DE LA GARE 0312').key).toBe('cafe de la gare');
	});

	it('is a pure function of the label', () => {
		const label = 'CB CARREFOUR 1234 PARIS 03/12';
		expect(cleanPayee(label)).toEqual(cleanPayee(label));
	});
});

describe('cleanPayee cost', () => {
	// Separates an index walk from a slice per skipped token, which is quadratic in token count.
	it('stays linear on a label of many leading numeric tokens', () => {
		const label = 'CB ' + '12 '.repeat(50_000) + 'CARREFOUR';
		const started = performance.now();
		expect(cleanPayee(label).name).toBe('Carrefour');
		expect(performance.now() - started).toBeLessThan(500);
	});

	// Separates a linear scan from a backtracking one: a pathological label of 100k characters
	// must clean in well under a second.
	it('stays linear on a long adversarial label', () => {
		const label = 'CB ' + 'A1'.repeat(50_000) + ' ' + '/'.repeat(50_000);
		const started = performance.now();
		cleanPayee(label);
		expect(performance.now() - started).toBeLessThan(500);
	});
});

// The issue's done figure: the share of merchants whose synthetic labels collapse to one key.
// Re-derive with `npx vitest run src/lib/domain/payee.spec.ts`.
const SYNTHETIC_MERCHANTS: Record<string, string[]> = {
	carrefour: [
		'CB CARREFOUR 1234 PARIS 03/12',
		'CB CARREFOUR 0567 LYON 28/11',
		'CARTE X4512 01/12 CARREFOUR 0099'
	],
	monoprix: [
		'CB MONOPRIX 0567 03/12',
		'CARTE X4512 03/12 MONOPRIX 0567',
		'PAIEMENT PAR CARTE X4512 MONOPRIX 0112'
	],
	'free mobile': [
		'PRLV SEPA FREE MOBILE ECH/031225',
		'PRELEVEMENT SEPA FREE MOBILE REF 8812345',
		'PRLV FREE MOBILE 0112'
	],
	edf: ['PRLV SEPA EDF ECH/031225 ID EMETTEUR/FR12ZZZ123456', 'PRLV SEPA EDF REF 991'],
	tesco: [
		'CARD PAYMENT TO TESCO 3021 ON 03/12',
		'CONTACTLESS PAYMENT TESCO 3021',
		'POS PURCHASE TESCO #4410'
	],
	starbucks: ['POS PURCHASE STARBUCKS #12345 SEATTLE WA', 'CB STARBUCKS 0412 03/12'],
	indigo: ['CB INDIGO00780216', 'CB INDIGO 0078 03/12']
};

describe('cleanPayee done figure', () => {
	it('collapses every synthetic merchant to exactly one key', () => {
		const merchants = Object.entries(SYNTHETIC_MERCHANTS);
		const collapsed = merchants.filter(
			([, labels]) => new Set(labels.map((label) => cleanPayee(label).key)).size === 1
		);
		const labelCount = merchants.reduce((sum, [, labels]) => sum + labels.length, 0);
		console.info(
			`payee keys: ${collapsed.length}/${merchants.length} merchants over ${labelCount} labels`
		);
		expect(collapsed.map(([merchant]) => merchant)).toEqual(
			merchants.map(([merchant]) => merchant)
		);
	});
});
