import { describe, expect, it } from 'vitest';
import { parseCsvTransactions } from '../csv';
import { parseRows } from '../utils/csv';
import { MAISON_V3_HEADER } from './maison-v3';
import { MAISON_V4_HEADER, matchesMaisonV4Header } from './maison-v4';
import { readMaisonAccount } from './maison-v4';
import { buildTransactionsCsv, TRANSACTION_CSV_HEADER } from '$lib/server/transactions/exportCsv';
import type { TransactionCsvRow } from '$lib/server/transactions/exportCsv';
import type { TransactionNature } from '$lib/domain/transaction';

/**
 * « maison » version 4: version 3 plus the currency of each line (#1480).
 *
 * Since #1451 each amount is written at its own exponent, so `1200` on a yen line is 1200 yen. A
 * file mixing currencies said nothing about which line was which, and its re-import read every
 * line at the destination's exponent. Each assertion names the two states it separates.
 */

const NO_MAPPINGS = new Map<string, TransactionNature>();

/** A version 4 file as the export wrote it before #1603: today's export minus its trailing
 *  `nature_ligne` column. Every fixture here leaves that column blank. */
function v4Export(...args: Parameters<typeof buildTransactionsCsv>): string {
	return buildTransactionsCsv(...args)
		.split('\r\n')
		.map((line) => line.split(';').slice(0, -1).join(';'))
		.join('\r\n');
}

function row(overrides: Partial<TransactionCsvRow> = {}): TransactionCsvRow {
	return {
		id: 'tx-1',
		currency: 'EUR',
		exponent: 2,
		date: new Date('2026-06-12T00:00:00.000Z'),
		label: 'Leroy Merlin',
		amountCents: 8050,
		type: 'expense',
		source: 'csv',
		manualCategory: null,
		natureManual: null,
		category: { name: 'Maison' },
		splits: [],
		...overrides
	} as TransactionCsvRow;
}

const YEN_ROW = row({
	id: 'tx-2',
	currency: 'JPY',
	exponent: 0,
	label: 'Konbini',
	amountCents: 1200,
	category: { name: 'Courses' }
});

function lineOf(header: string, cells: string[]): string {
	return `${header}\r\n${cells.join(';')}`;
}

const EUR_LINE = [
	'2026-06-12',
	'Leroy Merlin',
	'Maison',
	"'-80.50",
	'expense',
	'',
	'csv',
	"'-80.50",
	'1/1',
	'Maison',
	''
];

describe('profil maison v4', () => {
	it('is version 3 plus a trailing `devise` column, the shape the export wrote before #1603', () => {
		expect.assertions(3);

		// Appended, never inserted: every column a version 3 reader knows keeps its index.
		expect(MAISON_V4_HEADER).toBe(`${MAISON_V3_HEADER};devise`);
		// Version 5 (#1603) only appended `nature_ligne`; `maison-v5.spec.ts` pins the export to it.
		expect(TRANSACTION_CSV_HEADER).toBe(`${MAISON_V4_HEADER};nature_ligne`);
		expect(v4Export([row()], NO_MAPPINGS).split('\r\n')[0]).toBe(MAISON_V4_HEADER);
	});

	it('writes each line in its own currency', () => {
		expect.assertions(2);

		const [eur, yen] = v4Export([row(), YEN_ROW], NO_MAPPINGS)
			.split('\r\n')
			.slice(1)
			.map((line) => line.split(';'));

		// Separates « the code of the row » from « one code for the file », or no code at all.
		expect(eur.at(-1)).toBe('EUR');
		expect(yen.at(-1)).toBe('JPY');
	});

	// The PARSER's half of the trip: no destination yet, as `/import` parses before the account is
	// known. Into one account, only that account's currency is kept (next test, and the db-smoke).
	it('parses a file mixing euros and yen, each amount at its own exponent', () => {
		expect.assertions(4);

		const result = parseCsvTransactions(v4Export([row(), YEN_ROW], NO_MAPPINGS));

		expect(result.invalidRows).toStrictEqual([]);
		// The state this branch starts in: the yen line read at two decimals is 12.00, so 1200 came
		// back as 120000 hundredths of an unknown unit.
		expect(
			result.transactions.map(({ amountCents, exponent, declaredCurrency }) => ({
				amountCents,
				exponent,
				declaredCurrency
			}))
		).toStrictEqual([
			{ amountCents: -8050, exponent: 2, declaredCurrency: 'EUR' },
			{ amountCents: -1200, exponent: 0, declaredCurrency: 'JPY' }
		]);
		// The file-level declaration the import screens decide the account question with.
		expect(result.summary.declaredCurrencies).toStrictEqual(['EUR', 'JPY']);
		expect(result.summary.profile).toBe('maison');
	});

	// F1 of the contradiction pass: a yen bucket created before #1451 is stored at exponent 2, so its
	// export writes `1200.00` beside JPY. Read at the table's exponent 0, the fraction was refused
	// and every row of a file version 3 round-tripped came back invalid.
	it('reads a pre-#1451 yen bucket export, whose amounts carry two zero decimals', () => {
		expect.assertions(2);

		const csv = v4Export([row({ currency: 'JPY', exponent: 2, amountCents: 120000 })], NO_MAPPINGS);
		const result = parseCsvTransactions(csv, { exponent: 2 });

		expect(result.invalidRows).toStrictEqual([]);
		expect(result.transactions.map((t) => [t.amountCents, t.exponent])).toStrictEqual([[-1200, 0]]);
	});

	it('still refuses a non-zero fraction finer than the declared currency', () => {
		expect.assertions(1);

		const line = [...EUR_LINE.slice(0, 3), "'-1200.50", 'expense', '', 'csv', "'-1200.50"]
			.concat(EUR_LINE.slice(8))
			.concat('JPY');
		const result = parseCsvTransactions(lineOf(MAISON_V4_HEADER, line));

		expect(result.invalidRows.map((refusal) => refusal.fact.code)).toStrictEqual([
			'invalid-amount'
		]);
	});

	it('keeps only the destination currency when told to, and lists the others', () => {
		expect.assertions(2);

		const result = parseCsvTransactions(v4Export([row(), YEN_ROW], NO_MAPPINGS), {
			onlyCurrency: 'EUR'
		});

		expect(result.transactions.map((t) => t.declaredCurrency)).toStrictEqual(['EUR']);
		expect(result.invalidRows.map((refusal) => refusal.fact)).toStrictEqual([
			{ code: 'other-currency', currency: 'JPY' }
		]);
	});

	it('refuses a line naming a currency the import does not know, on that line', () => {
		expect.assertions(2);

		const result = parseCsvTransactions(lineOf(MAISON_V4_HEADER, [...EUR_LINE, 'XYZ']));

		expect(result.transactions).toStrictEqual([]);
		expect(result.invalidRows.map((refusal) => refusal.fact)).toStrictEqual([
			{ code: 'unsupported-currency', currency: 'XYZ' }
		]);
	});

	it('reads a blank currency cell as declaring nothing, at the destination exponent', () => {
		expect.assertions(2);

		const result = parseCsvTransactions(lineOf(MAISON_V4_HEADER, [...EUR_LINE, '']), {
			exponent: 2
		});

		expect(result.transactions.map((t) => [t.amountCents, t.declaredCurrency])).toStrictEqual([
			[-8050, undefined]
		]);
		expect(result.summary.declaredCurrencies).toStrictEqual([]);
	});

	it('refuses a split whose parts name two currencies rather than summing them', () => {
		expect.assertions(1);

		const part = (amount: string, category: string, index: string, currency: string) => [
			'2026-06-12',
			'Leroy Merlin',
			category,
			amount,
			'expense',
			'',
			'csv',
			"'-80.50",
			index,
			'Maison',
			'',
			currency
		];
		const csv = [
			MAISON_V4_HEADER,
			part("'-50.00", 'Bricolage', '1/2', 'EUR').join(';'),
			part("'-30.50", 'Jardin', '2/2', 'USD').join(';')
		].join('\r\n');

		// Separates « a group is one currency » from « two currencies summed as one total ».
		expect(parseCsvTransactions(csv).transactions).toStrictEqual([]);
	});

	it('refuses a header that merely STARTS WITH the version 4 one', () => {
		expect.assertions(2);

		expect(matchesMaisonV4Header(`${MAISON_V4_HEADER};extra`.split(';'))).toBe(false);
		expect(matchesMaisonV4Header(MAISON_V4_HEADER.split(';'))).toBe(true);
	});

	it('reads the account of a version 4 file from its `compte` column, not its last one', () => {
		expect.assertions(2);

		const csv = v4Export([row(), YEN_ROW], NO_MAPPINGS, undefined, {
			accountName: 'Compte Japon'
		});

		// The last column is `devise` now: a reader that took « the last one » names an account JPY.
		expect(readMaisonAccount(parseRows(csv))).toBe('Compte Japon');
		// A version 3 file still names its account.
		const v3 = [MAISON_V3_HEADER, EUR_LINE.slice(0, 10).concat('Compte courant').join(';')].join(
			'\r\n'
		);
		expect(readMaisonAccount(parseRows(v3))).toBe('Compte courant');
	});
});

describe('a file at the exact version 3 header', () => {
	it('still imports, at the destination exponent, declaring no currency', () => {
		expect.assertions(3);

		const v3 = [MAISON_V3_HEADER, EUR_LINE.join(';')].join('\r\n');
		const result = parseCsvTransactions(v3);

		expect(result.invalidRows).toStrictEqual([]);
		expect(result.transactions.map((t) => [t.amountCents, t.declaredCurrency])).toStrictEqual([
			[-8050, undefined]
		]);
		expect(result.summary.declaredCurrencies ?? []).toStrictEqual([]);
	});
});
