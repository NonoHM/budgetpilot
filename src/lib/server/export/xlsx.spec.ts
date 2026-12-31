import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readSheet } from 'read-excel-file/node';
import { EXCEL_EXPORT_HEADERS } from '$lib/domain/excelExport';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import type { TransactionScope } from '$lib/server/transactions/scope';

const db = vi.hoisted(() => ({
	prisma: {
		transaction: { count: vi.fn(), findMany: vi.fn() },
		categoryNatureMapping: { findMany: vi.fn(async () => []) },
		account: { findMany: vi.fn(async () => [] as unknown[]) }
	}
}));
vi.mock('$lib/server/db', () => ({ prisma: db.prisma }));

const { EXCEL_MAX_TRANSACTIONS, writeXlsx } = await import('./xlsx');

type Scope = Exclude<TransactionScope, { kind: 'invalid' }>;
const sql = { kind: 'sql', filters: { category: '' }, where: { userId: 'u' } } as unknown as Scope;
const scan = (rows: number) =>
	({
		kind: 'scan',
		filters: { category: '' },
		collect: async () => new Array(rows)
	}) as unknown as Scope;

beforeEach(() => vi.clearAllMocks());

const stored = (over: object = {}) => ({
	id: 't',
	accountId: 'a',
	date: new Date('2026-07-01'),
	label: 'Marché',
	amountCents: 1200,
	currency: 'EUR',
	exponent: 2,
	type: 'expense',
	source: 'manual',
	natureManual: null,
	transferPairId: null,
	manualCategory: null,
	category: { name: UNCLASSIFIED_CATEGORY },
	splits: [],
	tags: [],
	notes: null,
	...over
});

async function written() {
	const { body, transactions } = await writeXlsx('u', sql);
	const file = Buffer.from(await new Response(body).arrayBuffer());
	return { transactions, lines: await readSheet(file) };
}

/** Whose rows reach the file is asserted on a real engine, in `xlsx.db-smoke.ts`. */
describe('the Excel export', () => {
	it('refuses past its bound before reading a row, and says what to do', async () => {
		db.prisma.transaction.count.mockResolvedValue(EXCEL_MAX_TRANSACTIONS + 1);
		const refusal = await writeXlsx('u', sql).catch((caught) => caught);
		expect(refusal.status).toBe(413);
		expect(refusal.body.message.replace(/\s/g, ' ')).toBe(
			'50 000 transactions au plus en Excel. Réduire la période, ou choisir CSV.'
		);
		expect(db.prisma.transaction.findMany).not.toHaveBeenCalled();
	});

	it('refuses past its bound a search, which only its own read can count', async () => {
		await expect(writeXlsx('u', scan(EXCEL_MAX_TRANSACTIONS + 1))).rejects.toMatchObject({
			status: 413
		});
	});

	it('writes the words of the screen, in the language of the member', async () => {
		db.prisma.transaction.count.mockResolvedValue(1);
		db.prisma.account.findMany.mockResolvedValue([
			{ id: 'a', name: 'Compte manuel', nameKey: null, source: 'manual', institution: null }
		]);
		db.prisma.transaction.findMany.mockResolvedValue([stored()]);
		const { transactions, lines } = await written();
		expect(transactions).toBe(1);
		expect(lines).toEqual([
			EXCEL_EXPORT_HEADERS.fr,
			[
				new Date('2026-07-01'),
				'Marché',
				'Non catégorisé',
				-12,
				'EUR',
				'Dépense réelle',
				'Saisie manuelle',
				null,
				null,
				null
			]
		]);
	});

	it('masks in a note what the detail panel masks, and leaves out a note that repeats the label', async () => {
		db.prisma.transaction.count.mockResolvedValue(3);
		db.prisma.transaction.findMany.mockResolvedValue([
			stored({ source: 'Bank', notes: 'Card 12345678' }),
			stored({ source: 'Bank', notes: 'Card 4242 4242 4242 4242' }),
			stored({ source: 'Bank', notes: 'Marché' }),
			// Whole: the panel cuts at 96 characters, a file has the room.
			stored({ source: 'Bank', notes: 'long '.repeat(40).trim() })
		]);
		const { lines } = await written();
		expect(lines.slice(1).map((line) => line[8])).toEqual([
			'Card 123…',
			'Card 4242…',
			null,
			'long '.repeat(40).trim()
		]);
	});

	it("puts the member's note first, whole, then the text of the bank", async () => {
		db.prisma.transaction.count.mockResolvedValue(2);
		db.prisma.transaction.findMany.mockResolvedValue([
			stored({ source: 'Bank', notes: 'VIR 12345678', memberNote: 'Contrat 12345678' }),
			stored({ source: 'manual', notes: 'Contrat 12345678' })
		]);
		const { lines } = await written();
		expect(lines.slice(1).map((line) => line[8])).toEqual([
			'Contrat 12345678\nVIR 123…',
			'Contrat 12345678'
		]);
	});
});
