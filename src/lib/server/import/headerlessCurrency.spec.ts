import { describe, expect, it } from 'vitest';
import {
	currencyCodeColumns,
	currencyColumnsToAsk,
	readCurrencyAnswer
} from './headerlessCurrency';
import { columnProposals } from './columnProposals';
import { parseCsvTransactions } from './csv';
import type { ParsedCsvRow } from './types';

function rowsOf(...lines: string[][]): ParsedCsvRow[] {
	return lines.map((cells, index) => ({ cells, lineNumber: index + 1 }) as unknown as ParsedCsvRow);
}

describe('currencyCodeColumns (#1213)', () => {
	it('finds a column whose every non-blank cell is a code, line 1 included', () => {
		const rows = rowsOf(
			['2026-06-01', 'A', '-1', 'USD'],
			['2026-06-02', 'B', '-2', ''],
			['2026-06-03', 'C', '-3', '€']
		);
		expect(currencyCodeColumns(rows, false)).toEqual([3]);
	});

	/** #1601: `Ccy` read as a value is the one non-code; one further down still rules the column out. */
	it('finds a column under a header line read as data, and no column with a later word', () => {
		const head = ['date', 'label', 'amount', 'Ccy', 'Note'];
		const rows = rowsOf(
			head,
			['2026-06-01', 'A', '-1', 'USD', 'USD'],
			['2026-06-02', 'B', '-2', 'USD', 'n/a']
		);
		expect(currencyCodeColumns(rows, false)).toEqual([3]);
		expect(columnProposals(rows, false).designated.currency).toBe(3);
	});

	/**
	 * The lines above the first one carrying a date AND an amount are not data, whatever they hold and
	 * under either answer. From there on every value counts: « n/a » still rules the column out.
	 */
	it.each([true, false])('ignores every line above the data (header row: %s)', (hasHeaderRow) => {
		const rows = rowsOf(
			['Statement', 'June', '2026', 'USD', ''],
			['Closed on', '2026-06-30', '', 'today', ''],
			['date', 'label', 'amount', 'Ccy', 'Note'],
			['2026-06-01', 'A', '-1.00', 'USD', 'USD'],
			['2026-06-02', 'B', '-2.00', '', 'n/a'],
			['2026-06-03', 'C', '-3.00', 'USD', 'USD']
		);
		expect(currencyCodeColumns(rows, hasHeaderRow)).toEqual([3]);
	});

	it('reads a word on a transaction line as a value, line 1 included', () => {
		const rows = rowsOf(
			['2026-06-01', 'A', '-1.00', 'resto'],
			['2026-06-02', 'B', '-2.00', 'cadeau'],
			['2026-06-03', 'C', '-3.00', 'EUR']
		);
		expect(currencyCodeColumns(rows, false)).toEqual([]);
	});

	/** Line 1 read as headers is never data, even when it reads as a transaction. */
	it('leaves line 1 out when it is the header row, and in when it is not', () => {
		const rows = rowsOf(['2026-06-01', 'A', '-1.00', 'resto'], ['2026-06-02', 'B', '-2.00', 'USD']);
		expect(currencyCodeColumns(rows, true)).toEqual([3]);
		expect(currencyCodeColumns(rows, false)).toEqual([]);
	});

	/** « 01/06/26 » is no date this app reads: with no transaction line, only the header is left out. */
	it('falls back to the answer about line 1 when no line carries a date and an amount', () => {
		const rows = rowsOf(['date', 'label', 'amount', 'Ccy'], ['01/06/26', 'A', '-1.00', 'USD']);
		expect(currencyCodeColumns(rows, true)).toEqual([3]);
		expect(currencyCodeColumns(rows, false)).toEqual([]);
	});

	it('does not read lowercase words that spell codes, nor unknown capitals, nor a blank column', () => {
		const rows = rowsOf(['all', 'TTC', '', 'USD'], ['top', 'TTC', '', 'n/a']);
		expect(currencyCodeColumns(rows, false)).toEqual([]);
	});
});

describe('currencyColumnsToAsk, off the parse (#1591, #1601)', () => {
	const ask = (lines: string[], destination = 'EUR') =>
		currencyColumnsToAsk(parseCsvTransactions(lines.join('\n')).summary, destination);

	it('asks a column holding a code other than the destination, never one read by name', () => {
		const file = [
			'date;label;amount;Ccy;Devise',
			'2026-06-01;A;-1.00;USD;',
			'2026-06-02;B;-2.00;EUR;'
		];
		expect(ask(file)).toEqual([3]);
	});

	it('does not ask a column that only repeats the destination currency', () => {
		const file = ['date;label;amount;Ccy', '2026-06-01;A;-1.00;EUR', '2026-06-02;B;-2.00;EUR'];
		expect(ask(file)).toEqual([]);
		expect(ask(file, 'USD')).toEqual([3]);
	});

	/** « ALL » is a lek and a shop name: the label column is read as the label, the other is asked. */
	it('does not ask a column the parse reads as the date, the label or the amount', () => {
		const file = ['date;label;amount;Ccy', '2026-06-01;ALL;-1.00;USD', '2026-06-02;TRY;-2.00;USD'];
		expect(ask(file)).toEqual([3]);
	});

	/** The parse withholds its rows to ask the date; the column must leave that empty result too. */
	it('is still known when the parse stops to ask the date reading', () => {
		const file = ['date;label;amount;Ccy', '01/06/2026;A;-1.00;USD', '02/06/2026;B;-2.00;USD'];
		const result = parseCsvTransactions(file.join('\n'));
		expect(result.invalidRows.map((refusal) => refusal.fact.code)).toEqual([
			'ambiguous-date-order'
		]);
		expect(currencyColumnsToAsk(result.summary, 'EUR')).toEqual([3]);
	});
});

describe('columnProposals, currency (#1213)', () => {
	const rows = rowsOf(['2026-06-01', 'A', '-1.00', 'EUR'], ['2026-06-02', 'B', '-2.00', 'EUR']);

	it('designates the one column of codes when line 1 is data', () => {
		expect(columnProposals(rows, false).designated.currency).toBe(3);
	});

	/** #1262: with a header row the data lines are read, and line 1 (`Ccy`) does not hide the column. */
	it('proposes the column of codes under a header row too, skipping line 1', () => {
		const headed = rowsOf(['date', 'label', 'amount', 'Ccy'], ['2026-06-02', 'B', '-2.00', 'USD']);
		expect(columnProposals(headed, true).designated.currency).toBe(3);
	});

	it('designates none beside a named column that declares, and still one beside a blank one', () => {
		const beside = (named: string) =>
			columnProposals(
				rowsOf(
					['date', 'label', 'amount', 'currency', 'Ccy'],
					['2026-06-01', 'A', '-1.00', named, 'USD'],
					['2026-06-02', 'B', '-2.00', '', 'USD']
				),
				true
			);
		expect(beside('EUR').designated.currency).toBeNull();
		expect(beside('EUR').candidates.currency).toEqual([4]);
		expect(beside('').designated.currency).toBe(4);
	});

	it('designates neither of two columns of codes, and proposes both', () => {
		const two = rowsOf(
			['2026-06-01', 'A', '-1.00', 'USD', 'EUR'],
			['2026-06-02', 'B', '-2.00', 'USD', 'EUR']
		);
		const proposals = columnProposals(two, false);
		expect(proposals.designated.currency).toBeNull();
		expect(proposals.candidates.currency).toEqual([3, 4]);
	});
});

describe('readCurrencyAnswer (#1213)', () => {
	const mapping = { dateIndex: 0, labelIndex: 1, amountIndex: 2, categoryIndex: 4, columnCount: 6 };
	it.each([
		[null, { kind: 'absent' }],
		['', { kind: 'absent' }],
		['none', { kind: 'declined' }],
		['3', { kind: 'designated', index: 3 }],
		['5', { kind: 'designated', index: 5 }],
		['6', { kind: 'invalid' }],
		['4', { kind: 'invalid' }],
		['0', { kind: 'invalid' }],
		[' 3', { kind: 'invalid' }],
		['NONE', { kind: 'invalid' }]
	])('%j reads as %j', (raw, expected) => {
		expect(readCurrencyAnswer(raw, mapping)).toEqual(expected);
	});
});
