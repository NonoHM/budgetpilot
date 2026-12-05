import { describe, expect, it } from 'vitest';
import { parsedTotals } from '$lib/testing/parsedTotals';
import { parseCsvTransactions } from './csv';
import { readImportFile } from './file';
import { parseImportRows } from './csv';
import { accountDenominationFor } from './currencyDeclaration';
import { refusalLabel } from '$lib/i18n/refusalLabel';

/**
 * #1454 (C5 of #746): a statement in any ISO 4217 currency imports, into an account in that
 * currency. The ruling, red before the code:
 *
 * - IMPORTABLE = on the repository's ISO 4217 table (`domain/currencies.ts`). Since #1500 at any
 *   exponent: a row is read at its currency's (`currencyExponent.spec.ts`).
 * - ONE currency per file. Two importable currencies in one file refuse the whole file: the account
 *   step could otherwise answer one currency and be contradicted by the other forever.
 * - Never converted: the declaration still has to match the destination (`declaredCurrencyRefusal`).
 */

const generic = (currency: string, ...more: string[]) =>
	['date;label;amount;currency', `2026-08-01;Tesco;-12,30;${currency}`, ...more].join('\n') + '\n';

describe('#1454 a file in another currency', () => {
	it('imports a GBP file and carries GBP out, per row and for the file', () => {
		const result = parseCsvTransactions(generic('GBP', '2026-08-02;Boots;-4,10;gbp'));
		expect(result.invalidRows).toEqual([]);
		expect(result.transactions.map((row) => row.declaredCurrency)).toEqual(['GBP', 'GBP']);
		expect(result.summary.declaredCurrencies).toEqual(['GBP']);
	});

	it('imports a USD file declared by its amount header', () => {
		const result = parseCsvTransactions('Date;Label;Amount (USD)\n2026-08-01;Diner;-9.50\n', {
			profile: 'mapped',
			columnMapping: {
				matchBy: 'name',
				dateColumn: 'Date',
				labelColumn: 'Label',
				amountColumn: 'Amount (USD)',
				categoryColumn: null,
				dateIndex: null,
				labelIndex: null,
				amountIndex: null,
				categoryIndex: null,
				columnCount: 3
			}
		});
		expect(result.invalidRows).toEqual([]);
		expect(result.transactions[0]).toMatchObject({ amountCents: -950, declaredCurrency: 'USD' });
		expect(result.summary.declaredCurrencies).toEqual(['USD']);
	});

	it('imports a Revolut row in GBP', () => {
		const result = parseCsvTransactions(
			'Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance\n' +
				'CARD_PAYMENT,Current,2026-08-01 10:00:00,2026-08-01 10:00:00,Tesco,-12.30,0.00,GBP,COMPLETED,500.00\n'
		);
		expect(result.invalidRows).toEqual([]);
		expect(result.transactions[0].declaredCurrency).toBe('GBP');
		expect(result.summary.declaredCurrencies).toEqual(['GBP']);
	});

	it('imports an OFX statement whose CURDEF is USD', async () => {
		const ofx = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<?OFX OFXHEADER="200" VERSION="220" SECURITY="NONE" OLDFILEUID="NONE" NEWFILEUID="NONE"?>
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>USD</CURDEF>
<BANKACCTFROM><BANKID>1</BANKID><ACCTID>2</ACCTID><ACCTTYPE>CHECKING</ACCTTYPE></BANKACCTFROM>
<BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20261103</DTPOSTED><TRNAMT>-42.50</TRNAMT><FITID>A1</FITID><NAME>Diner</NAME></STMTTRN></BANKTRANLIST>
</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
		const read = await readImportFile(
			new File([ofx], 'statement.ofx', { type: 'application/octet-stream' })
		);
		const result = parseImportRows(read.rows, { signedByFormat: read.signedByFormat });
		expect(result.invalidRows).toEqual([]);
		expect(result.summary.declaredCurrencies).toEqual(['USD']);
	});

	// #1500 lifted the hundredths-only refusal: JPY and KWD now import at their own exponent
	// (`currencyExponent.spec.ts`).

	it('still refuses, on its row, a code ISO 4217 does not list', () => {
		const result = parseCsvTransactions(generic('XYZ'));
		expect(result.transactions).toEqual([]);
		expect(result.invalidRows.map((row) => row.fact)).toEqual([
			{ code: 'unsupported-currency', currency: 'XYZ' }
		]);
	});

	it('reads a file mixing two currencies whole while no account is chosen', () => {
		const result = parseCsvTransactions(
			generic('GBP', '2026-08-02;Monoprix;-8,40;EUR', '2026-08-03;Boots;-1,00;GBP')
		);
		expect(result.invalidRows).toEqual([]);
		expect(result.transactions.map((row) => row.declaredCurrency)).toEqual(['GBP', 'EUR', 'GBP']);
		expect(result.summary.declaredCurrencies).toEqual(['GBP', 'EUR']);
	});

	/**
	 * #1587: before the account is chosen, no figure adds two currencies. `-80,50 EUR` and
	 * `-1200 JPY` summed is 9250 of nothing. The summary's totals come from the write, in the
	 * account's one denomination (`persistImportedTransactions`), so the parse carries none.
	 */
	it('carries no debit or credit sum across currencies while no account is chosen', () => {
		const result = parseCsvTransactions(
			generic('EUR', '2026-08-02;Ramen;-1200;JPY', '2026-08-03;Refund;5,00;EUR')
		);
		expect(result.summary.declaredCurrencies).toEqual(['EUR', 'JPY']);
		expect(result.summary).not.toHaveProperty('totalDebitCents');
		expect(result.summary).not.toHaveProperty('totalCreditCents');
	});

	/**
	 * Owner, 2026-12-04: « le moins de frustration utilisateur ». The ACCOUNT decides: the rows in
	 * its currency import, every other row is listed with the way to add it (the same file into an
	 * account in that currency). Nothing guessed, nothing lost in silence, and the second import of
	 * the same file picks the other rows.
	 */
	it('keeps the rows in the account currency and lists the others, naming their currency', () => {
		const file = generic('GBP', '2026-08-02;Monoprix;-8,40;EUR', '2026-08-03;Boots;-1,00;GBP');

		const intoEur = parseCsvTransactions(file, { onlyCurrency: 'EUR' });
		expect(intoEur.transactions.map((row) => row.label)).toEqual(['Monoprix']);
		expect(intoEur.invalidRows.map((row) => [row.scope, row.fact])).toEqual([
			[
				{ kind: 'row', line: 2 },
				{ code: 'other-currency', currency: 'GBP' }
			],
			[
				{ kind: 'row', line: 4 },
				{ code: 'other-currency', currency: 'GBP' }
			]
		]);
		expect(intoEur.summary).toMatchObject({ validRows: 1, invalidRows: 2 });
		expect(parsedTotals(intoEur.transactions).debit).toBe(840);
		// The file still declares both: the declaration is a fact about the file (#600).
		expect(intoEur.summary.declaredCurrencies).toEqual(['GBP', 'EUR']);

		const intoGbp = parseCsvTransactions(file, { onlyCurrency: 'GBP' });
		expect(intoGbp.transactions.map((row) => row.label)).toEqual(['Tesco', 'Boots']);
		expect(intoGbp.invalidRows.map((row) => row.fact)).toEqual([
			{ code: 'other-currency', currency: 'EUR' }
		]);
	});

	it('does the same for a Revolut export mixing two pockets', () => {
		const header =
			'Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance';
		const result = parseCsvTransactions(
			[
				header,
				'CARD_PAYMENT,Current,2026-08-01 10:00:00,2026-08-01 10:00:00,Tesco,-12.30,0.00,GBP,COMPLETED,500.00',
				'CARD_PAYMENT,Current,2026-08-02 10:00:00,2026-08-02 10:00:00,Monoprix,-8.40,0.00,EUR,COMPLETED,90.00'
			].join('\n'),
			{ onlyCurrency: 'EUR' }
		);
		expect(result.transactions.map((row) => row.label)).toEqual(['Monoprix']);
		expect(result.invalidRows.map((row) => row.fact)).toEqual([
			{ code: 'other-currency', currency: 'GBP' }
		]);
	});

	it('tells the member how to add a line in another currency', () => {
		const sentence = refusalLabel({ code: 'other-currency', currency: 'GBP' });
		expect(sentence).toContain('GBP');
	});
});

describe('#1454 an account created from a statement', () => {
	it('is created in any importable currency the refusal names', () => {
		expect(accountDenominationFor('USD')).toEqual({ currency: 'USD', exponent: 2 });
		expect(accountDenominationFor('GBP')).toEqual({ currency: 'GBP', exponent: 2 });
		expect(accountDenominationFor('EUR')).toEqual({ currency: 'EUR', exponent: 2 });
	});

	it('is refused in a currency no file can be imported in, or a code not written as stored', () => {
		for (const code of ['HRK', 'XYZ', 'usd', ' USD', '', 'constructor', '__proto__']) {
			expect(accountDenominationFor(code)).toBeNull();
		}
	});
});
