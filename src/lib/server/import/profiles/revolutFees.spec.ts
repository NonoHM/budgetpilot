import { beforeEach, describe, expect, it } from 'vitest';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { overwriteGetLocale } from '$lib/paraglide/runtime';
import { parseCsvTransactions } from '../csv';

/**
 * #1659: a fee the bank takes on top of the amount is a row of its own, and only the file's own
 * balances decide it. Every figure here is invented.
 */

const HEADER =
	'Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance';

interface Line {
	label: string;
	amount: string;
	fee?: string;
	balance: string;
	product?: string;
	currency?: string;
	state?: string;
	day?: string;
}

function line({
	label,
	amount,
	fee = '0.00',
	balance,
	product = 'Current',
	currency = 'EUR',
	state = 'COMPLETED',
	day = '2026-03-14'
}: Line): string {
	const stamp = `${day} 10:00:00`;
	return ['CARD_PAYMENT', product, stamp, stamp, label, amount, fee, currency, state, balance].join(
		','
	);
}

const parse = (lines: Line[]) =>
	parseCsvTransactions([HEADER, ...lines.map(line)].join('\n'), { profile: 'revolut' });

/** Label and signed amount of every row, in order: what the ledger would hold. */
const money = (result: ReturnType<typeof parse>) =>
	result.transactions.map(({ label, amountCents, metadata }) => [
		label,
		metadata.type === 'expense' ? -amountCents : amountCents
	]);

const counts = ({ summary }: ReturnType<typeof parse>) => [
	summary.totalRows,
	summary.validRows,
	summary.invalidRows
];

const OPENING: Line = { label: 'Topup', amount: '100.00', balance: '100.00' };
const ON_TOP: Line = { label: 'Cash', amount: '-20.00', fee: '1.50', balance: '78.50' };
const INCLUDED: Line = { label: 'Cash', amount: '-20.00', fee: '1.50', balance: '80.00' };

beforeEach(() => overwriteGetLocale(() => 'fr'));

describe("the fee row in the member's language", () => {
	it('is named in it, under the same row id, so a language change between two steps keeps the row', () => {
		const french = parse([OPENING, ON_TOP]).transactions[2];
		overwriteGetLocale(() => 'en');
		const english = parse([OPENING, ON_TOP]).transactions[2];

		expect([french.label, english.label]).toStrictEqual(['Frais bancaires', 'Bank fee']);
		expect(english.id).toBe(french.id);
	});
});

describe('a fee the balance proves is on top', () => {
	it('is a second expense, and the sum equals the balance column', () => {
		const result = parse([OPENING, ON_TOP]);

		expect(money(result)).toStrictEqual([
			['Topup', 10_000],
			['Cash', -2_000],
			['Frais bancaires', -150]
		]);
		const [, original, fee] = result.transactions;
		expect(fee).toMatchObject({ date: original.date, exponent: 2, declaredCurrency: 'EUR' });
		expect(fee.id).not.toBe(original.id);
		// The original keeps the note it always had: its stored text does not change.
		expect(original.metadata.notes).toBe('CARD_PAYMENT | Current | Frais: 1.50');
		// The merchant is in the fee's notes and not in its label, which rules match on.
		expect(fee.metadata.notes).toBe('Cash | CARD_PAYMENT | Current | Frais: 1.50');
	});

	it('counts lines, not transactions, so valid plus invalid is still the rows read', () => {
		const result = parse([OPENING, ON_TOP, { ...ON_TOP, state: 'PENDING' }]);

		expect(result.transactions).toHaveLength(3);
		expect(counts(result)).toStrictEqual([3, 2, 1]);
	});

	it('is read the same in a file listed newest first', () => {
		expect(money(parse([ON_TOP, OPENING]))).toStrictEqual([
			['Cash', -2_000],
			['Frais bancaires', -150],
			['Topup', 10_000]
		]);
	});

	it('does not take the next row for the previous one', () => {
		// Read backwards, the refund after it makes the fee row look included: 89 to 99 is 10.
		const result = parse([
			OPENING,
			{ label: 'Shop', amount: '-10.00', fee: '1.00', balance: '89.00' },
			{ label: 'Shop', amount: '10.00', balance: '99.00' }
		]);

		expect(money(result)).toContainEqual(['Frais bancaires', -100]);
	});

	it('proves nothing when both directions explain as many rows, whichever way it is listed', () => {
		// 111 to 100: the fee is on top read one way, the topup is whole read the other way.
		const rows: Line[] = [
			{ label: 'Topup', amount: '11.00', balance: '111.00' },
			{ label: 'Shop', amount: '-10.00', fee: '1.00', balance: '100.00' }
		];

		expect(parse(rows).transactions).toHaveLength(2);
		expect(parse(rows.toReversed()).transactions).toHaveLength(2);
	});

	it('is not guessed for a row no balance proves, whatever the others prove', () => {
		// The first line has no previous balance: another statement may prove its fee included.
		const result = parse([
			{ label: 'First', amount: '-5.00', fee: '0.50', balance: '100.00' },
			ON_TOP
		]);

		expect(money(result)).toStrictEqual([
			['First', -500],
			['Cash', -2_000],
			['Frais bancaires', -150]
		]);
		expect(result.transactions[0].metadata.notes).toBe('CARD_PAYMENT | Current | Frais: 0.50');
	});

	it('needs the row after it to follow from its balance too', () => {
		// Listed out of order: the transfer includes its fee, and the row before it is not the one its
		// balance came from. 100 to 78.50 imitates a fee on top; 78.50 to 98.50 gives it away.
		const result = parse([
			OPENING,
			{ label: 'Transfer', amount: '-20.00', fee: '1.50', balance: '78.50' },
			{ label: 'Transfer fee', amount: '-1.50', balance: '98.50' },
			{ label: 'Shop', amount: '-5.00', balance: '73.50' },
			{ label: 'Shop2', amount: '-5.00', balance: '68.50' }
		]);

		expect(money(result)).toStrictEqual([
			['Topup', 10_000],
			['Transfer', -2_000],
			['Transfer fee', -150],
			['Shop', -500],
			['Shop2', -500]
		]);
	});

	it('is not proven when the row after it has no readable balance', () => {
		const next: Line = { label: 'Next', amount: '-1.00', balance: '' };

		expect(parse([OPENING, ON_TOP, next]).transactions).toHaveLength(3);
	});

	it('is not proven when the row after it cannot be placed at all', () => {
		const result = parseCsvTransactions(
			[HEADER, line(OPENING), line(ON_TOP), 'CARD_PAYMENT,Current'].join('\n'),
			{ profile: 'revolut' }
		);

		expect(result.transactions).toHaveLength(2);
	});

	it('is read inside one product and one currency', () => {
		const other = { label: 'Other', amount: '5.00' };
		const result = parse([
			OPENING,
			{ ...other, balance: '7.00', product: 'Savings' },
			{ ...other, balance: '9.00', currency: 'GBP' },
			ON_TOP
		]);

		expect(money(result)).toContainEqual(['Frais bancaires', -150]);
	});

	it('is not read across a completed row whose balance is missing', () => {
		// 100 to 78.50 would read as on top, but the row between moved an amount nobody can place.
		const result = parse([OPENING, { label: 'Gap', amount: '-1.50', balance: '' }, ON_TOP]);

		expect(result.transactions).toHaveLength(3);
	});

	it('is not read across a row that cannot be placed at all', () => {
		const result = parseCsvTransactions(
			[HEADER, line(OPENING), 'CARD_PAYMENT,Current', line(ON_TOP)].join('\n'),
			{ profile: 'revolut' }
		);

		expect(money(result)).toStrictEqual([
			['Topup', 10_000],
			['Cash', -2_000]
		]);
	});

	it('is read across a row in a currency the app cannot hold', () => {
		const result = parse([OPENING, { ...ON_TOP, currency: 'HRK' }, ON_TOP]);

		expect(money(result)).toContainEqual(['Frais bancaires', -150]);
	});

	it('is filed by the rules on its own label, never on the one of the row it came with', () => {
		const result = parseCsvTransactions([HEADER, line(OPENING), line(ON_TOP)].join('\n'), {
			profile: 'revolut',
			categorizationRules: [
				{ id: 'fees', pattern: 'Frais bancaires', targetCategory: 'Fees' },
				{ id: 'cash', pattern: 'Cash', targetCategory: 'Withdrawals' }
			]
		});

		expect(result.transactions.map(({ category }) => category)).toStrictEqual([
			UNCLASSIFIED_CATEGORY,
			'Withdrawals',
			'Fees'
		]);
	});

	it('is read across a row that never completed', () => {
		const result = parse([OPENING, { ...ON_TOP, state: 'REVERTED', balance: '' }, ON_TOP]);

		expect(money(result)).toContainEqual(['Frais bancaires', -150]);
	});

	it('is read at the currency exponent', () => {
		const result = parse([
			{ label: 'Topup', amount: '1000', fee: '0', balance: '1000', currency: 'JPY' },
			{ label: 'Cash', amount: '-200', fee: '15', balance: '785', currency: 'JPY' }
		]);

		expect(result.transactions[2]).toMatchObject({ amountCents: 15, exponent: 0 });
	});

	it('refuses the whole line when the fee is over the bound, never half of it', () => {
		const result = parse([
			OPENING,
			{ label: 'Cash', amount: '-20.00', fee: '20000000000.00', balance: '-19999999920.00' }
		]);

		expect(money(result)).toStrictEqual([['Topup', 10_000]]);
		expect(counts(result)).toStrictEqual([2, 1, 1]);
		expect(result.invalidRows[0].fact).toStrictEqual({
			code: 'transaction-invalid',
			violations: ['amount-too-large']
		});
	});
});

describe('the sign of a fee is the one the balance proves', () => {
	it('reads a negative cell as money out when the balance says so', () => {
		const result = parse([OPENING, { ...ON_TOP, fee: '-1.50' }]);

		expect(money(result)).toContainEqual(['Frais bancaires', -150]);
	});

	it('reads a refunded fee as money in when the balance says so', () => {
		const result = parse([
			OPENING,
			{ label: 'Refund', amount: '20.00', fee: '-1.50', balance: '121.50' }
		]);

		expect(money(result)).toContainEqual(['Frais bancaires', 150]);
	});
});

describe('a fee that is not proven on top', () => {
	it('adds no row when the balance proves it is inside the amount', () => {
		expect(money(parse([OPENING, INCLUDED]))).toStrictEqual([
			['Topup', 10_000],
			['Cash', -2_000]
		]);
	});

	it('adds no row when the balance matches neither reading', () => {
		const result = parse([OPENING, { ...ON_TOP, balance: '50.00' }]);

		expect(result.transactions).toHaveLength(2);
		expect(result.invalidRows).toStrictEqual([]);
	});
});

describe('a file whose rows prove both readings', () => {
	const MIXED: Line[] = [
		OPENING,
		ON_TOP,
		{ label: 'Shop', amount: '-8.50', fee: '0.50', balance: '70.00' }
	];

	it('gives each row its own reading, and the sum equals the balance column', () => {
		const result = parse(MIXED);

		expect(result.invalidRows).toStrictEqual([]);
		expect(money(result)).toStrictEqual([
			['Topup', 10_000],
			['Cash', -2_000],
			['Frais bancaires', -150],
			['Shop', -850]
		]);
		expect(money(result).reduce((sum, [, cents]) => sum + Number(cents), 0)).toBe(7_000);
		// The included fee stays readable where it always was.
		expect(result.transactions[3].metadata.notes).toBe('CARD_PAYMENT | Current | Frais: 0.50');
	});
});

describe('a line that is only a fee', () => {
	const PLAN: Line = { label: 'Plan', amount: '0.00', fee: '7.99', balance: '92.01' };

	it('gives the fee alone when the balance proves it was taken', () => {
		const result = parse([OPENING, PLAN]);

		expect(money(result)).toStrictEqual([
			['Topup', 10_000],
			['Frais bancaires', -799]
		]);
		expect(counts(result)).toStrictEqual([2, 2, 0]);
	});

	it('stands beside fees that are inside the amount', () => {
		const result = parse([
			OPENING,
			PLAN,
			{ label: 'Shop', amount: '-2.01', fee: '0.50', balance: '90.00' }
		]);

		expect(money(result)).toStrictEqual([
			['Topup', 10_000],
			['Frais bancaires', -799],
			['Shop', -201]
		]);
	});

	it('stays refused as zero when no balance proves it, whatever the others prove', () => {
		const result = parse([{ ...PLAN, product: 'Savings' }, OPENING, ON_TOP]);

		expect(money(result)).toStrictEqual([
			['Topup', 10_000],
			['Cash', -2_000],
			['Frais bancaires', -150]
		]);
		expect(counts(result)).toStrictEqual([3, 2, 1]);
	});

	it('stays refused as zero when the balance did not move', () => {
		const result = parse([OPENING, { ...PLAN, balance: '100.00' }, ON_TOP]);

		expect(money(result)).toContainEqual(['Frais bancaires', -150]);
		expect(result.invalidRows.map(({ fact }) => fact)).toStrictEqual([
			{ code: 'zero-amount', column: 'Montant' }
		]);
	});
});
