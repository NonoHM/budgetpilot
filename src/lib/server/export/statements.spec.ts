import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { overwriteGetLocale } from '$lib/paraglide/runtime';
import { readStatement } from '$lib/server/import/formats/statement';
import type { TransactionScope } from '$lib/server/transactions/scope';

const db = vi.hoisted(() => ({
	prisma: {
		categoryNatureMapping: { findMany: vi.fn(async () => []) },
		account: { findMany: vi.fn(async () => [] as unknown[]) }
	}
}));
vi.mock('$lib/server/db', () => ({ prisma: db.prisma }));

const { writeOfx } = await import('./ofx');
const { writeQif } = await import('./qif');

const stored = (over: object = {}) => ({
	id: 'row-1',
	accountId: 'account-1',
	date: new Date('2026-07-01'),
	label: 'Marché',
	amountCents: 1200,
	currency: 'EUR',
	exponent: 2,
	type: 'expense',
	source: 'csv',
	natureManual: null,
	transferPairId: null,
	manualCategory: null,
	category: { name: 'Courses' },
	splits: [],
	notes: null,
	...over
});
const scopeOf = (rows: object[]) =>
	({ kind: 'scan', filters: { category: '' }, collect: async () => rows }) as unknown as Exclude<
		TransactionScope,
		{ kind: 'invalid' }
	>;
const written = async (write: typeof writeOfx, ...rows: object[]) =>
	(await write('u', scopeOf(rows))).body as string;
const readBack = (text: string, format: 'ofx' | 'qif') =>
	readStatement(new TextEncoder().encode(text), format)
		.slice(1)
		.map(({ cells }) => cells);
const element = (text: string, tag: string) => new RegExp(`<${tag}>(.*?)</${tag}>`).exec(text)?.[1];

beforeEach(() => {
	overwriteGetLocale(() => 'fr');
	db.prisma.account.findMany.mockResolvedValue([
		{ id: 'account-1', name: 'Courant', source: 'csv', currency: 'EUR', exponent: 2 }
	]);
});

/** Whose rows reach the file is asserted on a real engine, in `statements.db-smoke.ts`. */
describe('the OFX file', () => {
	it('tells a credit from a debit, and identifies each transaction', async () => {
		const text = await written(writeOfx, stored(), stored({ id: 'row-2', type: 'income' }));
		expect(text.match(/<STMTTRN>.*/g)).toEqual([
			'<STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20260701105900</DTPOSTED>' +
				'<TRNAMT>-12.00</TRNAMT><FITID>row-1</FITID><NAME>Marché</NAME></STMTTRN>',
			'<STMTTRN><TRNTYPE>CREDIT</TRNTYPE><DTPOSTED>20260701105900</DTPOSTED>' +
				'<TRNAMT>12.00</TRNAMT><FITID>row-2</FITID><NAME>Marché</NAME></STMTTRN>'
		]);
	});

	it('covers from the first day to the last, whatever the order of the rows', async () => {
		const on = (date: string) => stored({ date: new Date(date) });
		const text = await written(writeOfx, on('2026-07-05'), on('2026-07-09'), on('2026-07-02'));
		expect([element(text, 'DTSTART'), element(text, 'DTEND')]).toEqual([
			'20260702105900',
			'20260709105900'
		]);
	});

	it('cuts a long label at a word, and gives it back whole', async () => {
		const label = 'VIREMENT SEPA RECU DE PAUL MERCIER LOYER DE JUILLET';
		const text = await written(writeOfx, stored({ label }));
		expect([element(text, 'NAME'), element(text, 'MEMO')]).toEqual([
			'VIREMENT SEPA RECU DE PAUL',
			'MERCIER LOYER DE JUILLET'
		]);
		expect(readBack(text, 'ofx')[0][1]).toBe(label);
	});

	it.each([
		['one long word, which no reader could join again', '😀'.repeat(400), 0, 255],
		['exactly the most a name holds', 'x'.repeat(32), 32, 0],
		['a word that ends where the name does', `${'x'.repeat(32)} y`, 32, 1]
	])('keeps to the lengths of the format: %s', async (_, label, name, memo) => {
		const text = await written(writeOfx, stored({ label }));
		const lengthOf = (tag: string) => Array.from(element(text, tag) ?? '').length;
		expect([lengthOf('NAME'), lengthOf('MEMO')]).toEqual([name, memo]);
	});

	// ASVS v5.0.0-1.2.1.
	it('holds in a label what would otherwise end an element', async () => {
		const label = 'A&B </NAME><X> \u0000"q"';
		const text = await written(writeOfx, stored({ label }));
		expect(text).not.toContain('<X>');
		expect(readBack(text, 'ofx')).toHaveLength(1);
		expect(readBack(text, 'ofx')[0][1]).toBe('A&B </NAME><X> "q"');
	});
});

describe('the QIF file', () => {
	it('starts with its type, and writes the day first in French, the month first in English', async () => {
		expect(await written(writeQif, stored({ notes: 'à deux' }))).toBe(
			'!Type:Bank\nD01/07/2026\nT-12.00\nPMarché\nMà deux\nLCourses\n^\n'
		);
		overwriteGetLocale(() => 'en');
		expect((await written(writeQif, stored())).split('\n')[1]).toBe('D07/01/2026');
	});

	it('writes the parts of a split after its total, with their notes', async () => {
		const splits = [
			{ amountCents: 500, position: 0, note: 'pain', category: { name: 'Courses' } },
			{ amountCents: 700, position: 1, note: null, category: { name: UNCLASSIFIED_CATEGORY } }
		];
		expect(await written(writeQif, stored({ splits }))).toBe(
			'!Type:Bank\nD01/07/2026\nT-12.00\nPMarché\nLCourses\n' +
				'SCourses\nEpain\n$-5.00\nS\n$-7.00\n^\n'
		);
	});

	it('writes no category for a transaction still to classify', async () => {
		const text = await written(writeQif, stored({ category: { name: UNCLASSIFIED_CATEGORY } }));
		expect(text).toBe('!Type:Bank\nD01/07/2026\nT-12.00\nPMarché\n^\n');
	});

	it.each([
		['[Livret A]', '(Livret A)'],
		['Bars/Restaurants', 'Bars-Restaurants'],
		['Maison: loyer', 'Maison- loyer']
	])(
		'takes from a category what means an account, a class or a subcategory: %s',
		async (name, kept) => {
			expect(await written(writeQif, stored({ category: { name } }))).toContain(`\nL${kept}\n`);
		}
	);

	it('keeps a label and a note on their line', async () => {
		const text = await written(
			writeQif,
			stored({ label: 'one\n^\nT999', notes: 'two\r\n^\u2028T888' })
		);
		expect(text).toBe('!Type:Bank\nD01/07/2026\nT-12.00\nPone ^ T999\nMtwo ^ T888\nLCourses\n^\n');
	});

	it('masks in a note what the detail panel masks, and leaves out one that repeats the label', async () => {
		const text = await written(
			writeQif,
			stored({ notes: 'Card 12345678' }),
			stored({ notes: 'Card 4242 4242 4242 4242' }),
			stored({ notes: 'Marché' })
		);
		expect(text.match(/^M.*/gm)).toEqual(['MCard 123…', 'MCard 4242…']);
	});

	it("puts the member's note first, on one line with the text of the bank", async () => {
		const text = await written(
			writeQif,
			stored({ notes: 'VIR', memberNote: 'à deux\navec Marie' })
		);
		expect(text.match(/^M.*/gm)).toEqual(['Mà deux avec Marie VIR']);
	});
});

describe('several files', () => {
	it.each([
		['OFX', writeOfx, '<LANGUAGE>FRA</LANGUAGE>'],
		['QIF', writeQif, 'D13/07/2026']
	])('all follow the language of the request in %s', async (_format, write, french) => {
		const names = ['Courant', 'Livret', 'Joint'];
		db.prisma.account.findMany.mockResolvedValue(
			names.map((name) => ({ id: name, name, source: 'csv', currency: 'EUR', exponent: 2 }))
		);
		const rows = names.map((accountId) => stored({ accountId, date: new Date('2026-07-13') }));
		const made = await write('u', scopeOf(rows));
		// The files are written as they are read, once the request and its language are gone.
		overwriteGetLocale(() => 'en');
		const files = [...made.files!].map(({ bytes }) =>
			new TextDecoder().decode(bytes as Uint8Array)
		);
		expect(files).toHaveLength(3);
		for (const file of files) expect(file).toContain(french);
	});
});
