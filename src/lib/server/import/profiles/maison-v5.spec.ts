import { describe, expect, it } from 'vitest';
import { parseCsvTransactions } from '../csv';
import { parseRows } from '../utils/csv';
import { MAISON_V4_HEADER } from './maison-v4';
import { MAISON_V5_HEADER, matchesMaisonV5Header, readMaisonAccount } from './maison-v5';
import { buildTransactionsCsv, TRANSACTION_CSV_HEADER } from '$lib/server/transactions/exportCsv';
import type { TransactionCsvRow } from '$lib/server/transactions/exportCsv';
import type { TransactionNature } from '$lib/domain/transaction';

/** « maison » version 5: version 4 plus the row's own nature (#1603). The round trip of the nature
 *  itself is pinned in `round-trip.spec.ts`; this file pins the format. */

const NO_MAPPINGS = new Map<string, TransactionNature>();
const ACCOUNT_NAME = 'BP · Compte courant';

function row(overrides: Partial<TransactionCsvRow> = {}): TransactionCsvRow {
	return {
		id: 'tx-1',
		currency: 'EUR',
		exponent: 2,
		date: new Date('2026-06-12T00:00:00.000Z'),
		label: 'Leroy Merlin',
		amountCents: 8000,
		type: 'expense',
		source: 'csv',
		manualCategory: null,
		natureManual: null,
		category: { name: 'Maison' },
		splits: [],
		transferPairId: null,
		...overrides
	};
}

describe('profil maison v5', () => {
	it('is the header the export writes: version 4 plus one column', () => {
		expect.assertions(2);

		// The pin: a column added to the export without telling the parser is red here.
		expect(MAISON_V5_HEADER).toBe(TRANSACTION_CSV_HEADER);
		expect(MAISON_V5_HEADER).toBe(`${MAISON_V4_HEADER};nature_ligne`);
	});

	it('reads the file back as maison, its account included', () => {
		expect.assertions(4);

		const csv = buildTransactionsCsv([row({ natureManual: 'fee' })], NO_MAPPINGS, undefined, {
			accountName: ACCOUNT_NAME
		});
		const parsed = parseCsvTransactions(csv);

		expect(parsed.summary.profile).toBe('maison');
		expect(parsed.invalidRows).toStrictEqual([]);
		expect(parsed.transactions.map((t) => t.metadata.natureManual)).toEqual(['fee']);
		expect(readMaisonAccount(parseRows(csv))).toBe(ACCOUNT_NAME);
	});

	it.each([
		['no account', null, undefined],
		['its account', ACCOUNT_NAME, ACCOUNT_NAME]
	])(
		'says where each line came from when it names %s (#1183, #1808)',
		(_case, accountName, exportedAccount) => {
			expect.assertions(2);

			const csv = buildTransactionsCsv(
				[
					row({ label: 'Marche', source: 'manual' }),
					row({ label: 'Ecart', source: 'adjustment' }),
					row({ source: 'csv' })
				],
				NO_MAPPINGS,
				undefined,
				{ accountName }
			);

			const version3 = csv
				.split('\r\n')
				.map((line) => line.split(';').slice(0, 11).join(';'))
				.join('\n');
			for (const file of [csv, version3]) {
				expect(
					parseCsvTransactions(file).transactions.map((t) => [t.exportedSource, t.exportedAccount])
				).toStrictEqual([
					['manual', exportedAccount],
					['adjustment', exportedAccount],
					['csv', exportedAccount]
				]);
			}
		}
	);

	it('refuses a row missing its last cell rather than reading it as a version 4 line', () => {
		expect.assertions(2);

		const parsed = parseCsvTransactions(
			[
				MAISON_V5_HEADER,
				"2026-06-12;Leroy Merlin;Maison;'-80.00;expense;spending;csv;'-80.00;1/1;Maison;;EUR"
			].join('\n')
		);

		expect(parsed.transactions).toStrictEqual([]);
		expect(parsed.invalidRows).toHaveLength(1);
	});

	it('refuses a header that merely STARTS WITH the version 5 one', () => {
		expect.assertions(2);

		expect(matchesMaisonV5Header(`${MAISON_V5_HEADER};solde`.split(';'))).toBe(false);
		expect(matchesMaisonV5Header(MAISON_V5_HEADER.split(';'))).toBe(true);
	});

	it('refuses an own nature that is not one', () => {
		expect.assertions(2);

		const parsed = parseCsvTransactions(
			[
				MAISON_V5_HEADER,
				"2026-06-12;Leroy Merlin;Maison;'-80.00;expense;spending;csv;'-80.00;1/1;Maison;;EUR;cadeau"
			].join('\n')
		);

		expect(parsed.transactions).toStrictEqual([]);
		expect(parsed.invalidRows).toHaveLength(1);
	});
});
