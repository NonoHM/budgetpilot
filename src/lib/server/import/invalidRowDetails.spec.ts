import { describe, expect, it } from 'vitest';
import { readImportFile } from './file';
import { importFileMaxBytes } from './resourceBounds';
import { parseCsvTransactionRows } from './csv';
import {
	buildInvalidRowDetails,
	otherCurrencyRows,
	withoutOtherCurrency
} from './invalidRowDetails';
import type { CsvRefusal } from './refusals';
import { groupInvalidRows } from '$lib/domain/groupInvalidRows';
import { refusalLabel } from '$lib/i18n/refusalLabel';

/**
 * #692 through the pieces `/import` chains, in its order: read the upload, parse it, shape the
 * refused rows, fold them into groups, and render each group's heading. Each piece has its own
 * spec; this one is about the JOIN, which is where a heading naming one row's currency over a
 * group of several would come from.
 *
 * The route passes more options than this (`maxBytes` aside, a mapping and category rules); none
 * of them reaches the currency check, which reads the file's own `currency` column.
 */
describe('the rows table on a file refused on two currencies', () => {
	it('gives each currency its own heading, naming that currency', async () => {
		const file = new File(
			[
				[
					'date,label,amount,category,currency',
					'2026-06-01,Libraire,-1240,Loisirs,HRK',
					'2026-06-02,Cafe,-3.100,Sorties,SLL',
					'2026-06-03,Musee,-900,Loisirs,HRK',
					'2026-06-04,Boulangerie,-2.20,Courses,EUR'
				].join('\n')
			],
			'mixed-currencies.csv',
			{ type: 'text/csv' }
		);

		const read = await readImportFile(file);
		const result = parseCsvTransactionRows(read.rows, {
			now: new Date('2026-12-27T10:00:00.000Z'),
			maxBytes: importFileMaxBytes()
		});
		const groups = groupInvalidRows(buildInvalidRowDetails(read.previewRowsByLine, result));

		expect(
			groups.map((group) => ({ heading: refusalLabel(group.head.fact), count: group.count }))
		).toEqual([
			{ heading: 'devise non prise en charge : « HRK »', count: 2 },
			{ heading: 'devise non prise en charge : « SLL »', count: 1 }
		]);
	});
});

/**
 * #1509: a line kept for an account in another currency is valid; it is told apart from the
 * refused rows rather than counted and drawn as one.
 */
describe('the lines kept for another currency', () => {
	const other = (line: number, currency: string): CsvRefusal => ({
		scope: { kind: 'row', line },
		fact: { code: 'other-currency', currency },
		field: 'currency'
	});
	const refused = (line: number): CsvRefusal => ({
		scope: { kind: 'row', line },
		fact: { code: 'split-sum-mismatch' },
		field: 'date'
	});

	it('counts them per currency, apart from the refused rows', () => {
		expect(
			otherCurrencyRows([other(2, 'GBP'), refused(3), other(4, 'USD'), other(5, 'GBP')])
		).toEqual([
			{ currency: 'GBP', rows: 2 },
			{ currency: 'USD', rows: 1 }
		]);
	});

	it('leaves a line that is also refused for another reason among the refused rows', () => {
		expect(otherCurrencyRows([other(2, 'GBP'), refused(2)])).toEqual([]);
	});

	it('drops them from the refusals the table lists', () => {
		expect(withoutOtherCurrency([other(2, 'GBP'), refused(3)]).map((r) => r.fact.code)).toEqual([
			'split-sum-mismatch'
		]);
	});
});
