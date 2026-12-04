import { describe, expect, it } from 'vitest';
import { parseCsvTransactions, parseImportRows } from './csv';
import { readImportFile } from './file';
import { accountDenominationFor } from './currencyDeclaration';
import { mapTransaction } from '$lib/server/banking/connectors/enablebanking';
import { rescaleMinorUnits } from '$lib/domain/money';
import { linkRefusal, type PairLeg } from '$lib/domain/transferPair';
import { toBase } from '$lib/domain/conversion';

/**
 * #1500: an amount is read at its currency's ISO 4217 exponent, never in hundredths by assumption.
 * 1200 yen is 1200 at exponent 0 (×100 at exponent 2 would store a hundredfold amount), 1.234
 * dinars is 1234 at exponent 3 (refused at 2, or ÷10 if rounded). Each `exponent` asserted below is
 * the scale of the integer beside it, which persist then converts EXACTLY into the bucket's.
 */

const generic = (currency: string, amount: string) =>
	`date;label;amount;currency\n2026-08-01;Ramen;${amount};${currency}\n`;

describe('#1500 a statement row is read at its declared currency exponent', () => {
	it.each([
		['JPY', '-1200', -1200, 0],
		['KWD', '-0,750', -750, 3],
		['BHD', '-0.500', -500, 3],
		['EUR', '-12,30', -1230, 2]
	])('reads %s %s as %i at exponent %i', (currency, amount, cents, exponent) => {
		const result = parseCsvTransactions(generic(currency, amount));
		expect(result.invalidRows).toEqual([]);
		expect(result.transactions[0]).toMatchObject({
			amountCents: cents,
			exponent,
			declaredCurrency: currency
		});
	});

	// Breaks: reading JPY at 2 accepts the cents; reading KWD at 2 refuses « 1,234 » above.
	it.each([
		['JPY', '-1200,50'],
		['KWD', '-1,2345'],
		['EUR', '-1,234']
	])('refuses %s %s, more fraction digits than the currency has', (currency, amount) => {
		const result = parseCsvTransactions(generic(currency, amount));
		expect(result.transactions).toEqual([]);
		expect(result.invalidRows.map((row) => row.fact)).toEqual([
			{ code: 'invalid-amount', column: 'amount' }
		]);
	});

	it('reads an undeclared file at the destination exponent the route passes', () => {
		const file = 'date;label;amount\n2026-08-01;Ramen;-1200\n2026-08-02;Sushi;-12,30\n';
		const result = parseCsvTransactions(file, { exponent: 0 });
		expect(result.transactions.map((row) => [row.amountCents, row.exponent])).toEqual([[-1200, 0]]);
		expect(result.invalidRows.map((row) => row.fact.code)).toEqual(['invalid-amount']);
	});

	it('reads an undeclared file in hundredths when no destination is known (unchanged)', () => {
		const result = parseCsvTransactions('date;label;amount\n2026-08-01;Ramen;-12,30\n');
		expect(result.transactions[0]).toMatchObject({ amountCents: -1230, exponent: 2 });
	});

	it('reads a Revolut row in its pocket currency exponent', () => {
		const result = parseCsvTransactions(
			'Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance\n' +
				'CARD_PAYMENT,Current,2026-08-01 10:00:00,2026-08-01 10:00:00,Ramen,-1200,0,JPY,COMPLETED,50000\n'
		);
		expect(result.invalidRows).toEqual([]);
		// Revolut rows carry a magnitude; the direction is in `metadata.type`.
		expect(result.transactions[0]).toMatchObject({ amountCents: 1200, exponent: 0 });
	});
});

describe('#1500 an account created from a statement', () => {
	it('is created at its currency exponent', () => {
		expect(accountDenominationFor('JPY')).toEqual({ currency: 'JPY', exponent: 0 });
		expect(accountDenominationFor('KWD')).toEqual({ currency: 'KWD', exponent: 3 });
		expect(accountDenominationFor('XYZ')).toBeNull();
	});
});

describe('#1500 a synced row is read at its declared currency exponent', () => {
	const row = (currency: string, amount: string) => ({
		status: 'BOOK',
		credit_debit_indicator: 'DBIT' as const,
		booking_date: '2026-11-02',
		transaction_amount: { currency, amount },
		remittance_information: ['CARD PAYMENT']
	});

	it.each([
		['JPY', '1500', -1500, 0],
		['KWD', '1.234', -1234, 3],
		['EUR', '12.34', -1234, 2]
	])('reads %s %s as %i at exponent %i', (currency, amount, cents, exponent) => {
		expect(mapTransaction(row(currency, amount) as never, 0)).toMatchObject({
			amountCents: cents,
			exponent
		});
	});
});

describe('#1500 rescaleMinorUnits', () => {
	it.each([
		[1200, 0, 2, 120000],
		[120000, 2, 0, 1200],
		[-1234, 3, 3, -1234],
		[1230, 2, 3, 12300]
	])('%i from %i to %i is %i', (value, from, to, expected) => {
		expect(rescaleMinorUnits(value, from, to)).toBe(expected);
	});

	it.each([
		[120050, 2, 0],
		[1234, 3, 2],
		[Number.MAX_SAFE_INTEGER, 0, 2]
	])('%i from %i to %i is not exact, so null', (value, from, to) => {
		expect(rescaleMinorUnits(value, from, to)).toBeNull();
	});
});

describe('#1500 a transfer between one currency at two exponents', () => {
	const leg = (over: Partial<PairLeg>): PairLeg => ({
		id: 'a',
		accountId: 'x',
		date: '2026-11-02',
		amountCents: -1200,
		kind: 'expense',
		currency: 'JPY',
		exponent: 0,
		transferPairId: null,
		splitCount: 0,
		...over
	});

	it('links 1200 yen at 0 with 1200.00 yen at 2 (a bucket stored before #1451)', () => {
		const into = leg({ id: 'b', accountId: 'y', amountCents: 120000, exponent: 2, kind: 'income' });
		expect(linkRefusal(leg({}), into)).toBeNull();
	});

	it('refuses 1200 yen against 1201.00 yen as unequal', () => {
		const into = leg({ id: 'b', accountId: 'y', amountCents: 120100, exponent: 2, kind: 'income' });
		expect(linkRefusal(leg({}), into)).toBe('unequal-amount');
	});
});

describe('#1500 one currency at two exponents in the base total', () => {
	it('converts a (JPY, 2) row into a JPY base without a rate', () => {
		const none = { member: [], reference: [] };
		expect(
			toBase(
				123456,
				{ currency: 'JPY', exponent: 2 },
				new Date(),
				{ currency: 'JPY', exponent: 0 },
				none
			)
		).toBe(1235);
		expect(
			toBase(
				1200,
				{ currency: 'JPY', exponent: 0 },
				new Date(),
				{ currency: 'JPY', exponent: 2 },
				none
			)
		).toBe(120000);
	});
});

describe('#1500 a provider amount written with more zeros than its currency has', () => {
	const row = (currency: string, amount: string) => ({
		status: 'BOOK',
		credit_debit_indicator: 'DBIT' as const,
		booking_date: '2026-11-02',
		transaction_amount: { currency, amount },
		remittance_information: ['CARD PAYMENT']
	});

	// A machine decimal with a dot and no grouping: trailing zeros change no value. Without this a
	// JPY row sent as « 1500.00 » aborted the whole connection's sync.
	it('reads JPY 1500.00 as 1500 and EUR 12.340 as 1234', () => {
		expect(mapTransaction(row('JPY', '1500.00') as never, 0)?.amountCents).toBe(-1500);
		expect(mapTransaction(row('EUR', '12.340') as never, 0)?.amountCents).toBe(-1234);
	});

	it('still refuses a fraction the currency cannot hold', () => {
		expect(() => mapTransaction(row('JPY', '1500.50') as never, 0)).toThrow(/amount/);
	});
});

/**
 * In a three-decimal currency, « 1,250 » is either 1.250 dinars or 1250 with a thousands separator.
 * The file exhibits the ambiguity (AGENTS.md file-evidence rule): a reading is applied only when
 * the column PROVES the separator is decimal (a cell another grouping could not write: « 0,750 »,
 * « 1250,500 », « 12,5 »). Otherwise the row is refused, never guessed: stored ×1000 it looks right.
 */
describe('#1500 a three-decimal amount whose separator could be a thousands one', () => {
	const kwd = (...amounts: string[]) =>
		'date;label;amount;currency\n' +
		amounts.map((amount, i) => `2026-08-0${i + 1};Row${i};${amount};KWD`).join('\n') +
		'\n';

	// At four decimals (UYW) « 1,250 » parses too, as 0.1250 or 1250.
	it('refuses « 1,250 » in a four-decimal currency as well', () => {
		const result = parseCsvTransactions(generic('UYW', '-1,250'));
		expect(result.invalidRows.map((row) => row.fact.code)).toEqual(['ambiguous-decimal-separator']);
	});

	it('refuses « 1,250 » when no cell proves the separator', () => {
		const result = parseCsvTransactions(kwd('-1,250', '-2,500'));
		expect(result.transactions).toEqual([]);
		expect(result.invalidRows.map((row) => row.fact.code)).toEqual([
			'ambiguous-decimal-separator',
			'ambiguous-decimal-separator'
		]);
	});

	it.each([['-0,750'], ['-1250,500'], ['-12,5']])(
		'reads « 1,250 » as 1.250 when the column also holds %s',
		(proof) => {
			const result = parseCsvTransactions(kwd('-1,250', proof));
			expect(result.invalidRows).toEqual([]);
			expect(result.transactions[0]).toMatchObject({ amountCents: -1250, exponent: 3 });
		}
	);
});

/**
 * Second contradiction pass. F2: « 0,750 » proves the COMMA is the decimal, so in the same column
 * « 2.500 » carries a grouping dot; reading it as 2.500 stored a thousandth of the amount. A column
 * proves one separator, and only a cell written with that one is read.
 */
describe('#1500 a column proves which separator is the decimal, not only that one is', () => {
	it('refuses « 2.500 » beside « 0,750 »', () => {
		const result = parseCsvTransactions(
			'date;label;amount\n2026-08-01;A;-0,750\n2026-08-02;B;-2.500\n',
			{
				exponent: 3
			}
		);
		expect(result.transactions.map((row) => row.amountCents)).toEqual([-750]);
		expect(result.invalidRows.map((row) => row.fact.code)).toEqual(['ambiguous-decimal-separator']);
	});

	// Third pass, low: a row refused for its own reasons (a footer with no date) proves nothing.
	it('takes no proof from a row with no readable date', () => {
		const result = parseCsvTransactions('date;label;amount\nTotal;;0,750\n2026-08-02;B;-1,250\n', {
			exponent: 3
		});
		expect(result.transactions).toEqual([]);
		expect(result.invalidRows.map((row) => row.fact.code)).toContain('ambiguous-decimal-separator');
	});

	it('refuses « 1,250 » when the column proves both separators', () => {
		const result = parseCsvTransactions(
			'date;label;amount\n2026-08-01;A;-0,750\n2026-08-02;B;-0.250\n2026-08-03;C;-1,250\n',
			{ exponent: 3 }
		);
		expect(result.invalidRows.map((row) => row.fact.code)).toEqual(['ambiguous-decimal-separator']);
	});
});

/**
 * Second contradiction pass F1: a statement format proves its decimal only where its GRAMMAR has no
 * grouping. OFX and CAMT write a machine decimal; QIF writes what Quicken displayed, « 1,500 » being
 * fifteen hundred. The proof now lives in the cell: OFX and CAMT amounts lose their trailing zeros
 * (which change no value), so « 1.250 » reaches the pipeline as « 1.25 » and nothing is ambiguous.
 */
describe('#1500 a statement amount in a three-decimal or zero-decimal currency', () => {
	const statement = async (body: string, name: string, exponent: number) => {
		const read = await readImportFile(new File([body], name, { type: 'application/octet-stream' }));
		return parseImportRows(read.rows, { signedByFormat: read.signedByFormat, exponent });
	};
	const ofx = (currency: string, amount: string) =>
		`<?xml version="1.0" encoding="UTF-8"?>
<?OFX OFXHEADER="200" VERSION="220" SECURITY="NONE" OLDFILEUID="NONE" NEWFILEUID="NONE"?>
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>${currency}</CURDEF>
<BANKACCTFROM><BANKID>1</BANKID><ACCTID>123</ACCTID><ACCTTYPE>CHECKING</ACCTTYPE></BANKACCTFROM>
<BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20261103</DTPOSTED><TRNAMT>${amount}</TRNAMT><FITID>A1</FITID><NAME>Taxi</NAME></STMTTRN></BANKTRANLIST>
</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
	const camt = (currency: string, amount: string) =>
		`<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02">
<BkToCstmrStmt><GrpHdr><MsgId>M1</MsgId><CreDtTm>2026-11-30T20:00:00</CreDtTm></GrpHdr>
<Stmt><Id>S1</Id><Acct><Id><Othr><Id>123</Id></Othr></Id><Ccy>${currency}</Ccy></Acct>
<Ntry><Amt Ccy="${currency}">${amount}</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>BOOK</Sts>
<BookgDt><Dt>2026-11-03</Dt></BookgDt><AddtlNtryInf>Taxi</AddtlNtryInf></Ntry>
</Stmt></BkToCstmrStmt></Document>`;

	it('refuses a QIF « 1,500 » going into a three-decimal account: fifteen hundred or one and a half', async () => {
		const result = await statement('!Type:Bank\nD03/11/2026\nT-1,500\nPTaxi\n^\n', 'r.qif', 3);
		expect(result.transactions).toEqual([]);
		expect(result.invalidRows.map((row) => row.fact.code)).toEqual(['ambiguous-decimal-separator']);
	});

	it.each([
		['OFX', ofx('KWD', '-1.250'), 'r.ofx', 3, -1250],
		['CAMT', camt('KWD', '1.250'), 'r.xml', 3, -1250],
		['OFX', ofx('JPY', '-1500.00'), 'r.ofx', 0, -1500],
		['CAMT', camt('JPY', '1500.00'), 'r.xml', 0, -1500]
	])('reads %s amount as a machine decimal', async (_format, body, name, exponent, cents) => {
		const result = await statement(body, name, exponent);
		expect(result.invalidRows).toEqual([]);
		expect(result.transactions.map((row) => [row.amountCents, row.exponent])).toEqual([
			[cents, exponent]
		]);
	});
});
