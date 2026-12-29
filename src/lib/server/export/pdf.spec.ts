import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { DEFAULT_PDF_STYLE } from '$lib/pdf/style';
import { readPdf } from '$lib/testing/pdf';
import type { TransactionScope } from '$lib/server/transactions/scope';

const db = vi.hoisted(() => ({
	prisma: {
		transaction: { count: vi.fn(), findMany: vi.fn() },
		categoryNatureMapping: { findMany: vi.fn(async () => []) },
		account: { findMany: vi.fn(async () => [] as unknown[]) },
		tag: { findFirst: vi.fn(async () => null) },
		pdfStyle: { findUnique: vi.fn(async (): Promise<unknown> => null) }
	}
}));
vi.mock('$lib/server/db', () => ({ prisma: db.prisma }));
vi.mock('$lib/server/money/totalsCurrency', async (original) => ({
	...(await original<object>()),
	totalsCurrency: async () => ({ currency: 'VND', exponent: 0 })
}));

const { PDF_MAX_LINES, writePdf } = await import('./pdf');

type Scope = Exclude<TransactionScope, { kind: 'invalid' }>;
const filters = { query: '', category: '', fromParam: '', toParam: '' };
const sql = (over: object = {}) =>
	({ kind: 'sql', filters: { ...filters, ...over }, where: { userId: 'u' } }) as unknown as Scope;

beforeEach(() => {
	vi.clearAllMocks();
	db.prisma.transaction.count.mockResolvedValue(1);
	db.prisma.transaction.findMany.mockResolvedValue([]);
});

const stored = (over: object = {}) => ({
	id: 't',
	accountId: 'a',
	date: new Date('2026-07-01'),
	label: 'Marché',
	amountCents: 12000,
	currency: 'VND',
	exponent: 0,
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

async function written(scope = sql()) {
	const { body, transactions } = await writePdf('u', scope);
	return {
		transactions,
		...(await readPdf(new Uint8Array(await new Response(body).arrayBuffer())))
	};
}

/** The figures against the screen's, and whose rows they are, in `pdf.db-smoke.ts`. */
describe('the PDF export', () => {
	it('refuses past its bound before reading a row, and says what to do', async () => {
		db.prisma.transaction.count.mockResolvedValue(PDF_MAX_LINES + 1);
		const refusal = await writePdf('u', sql()).catch((caught) => caught);
		expect(refusal.status).toBe(413);
		expect(refusal.body.message.replace(/\s/g, ' ')).toBe(
			'10 000 lignes au plus en PDF. Réduire la période, ou choisir Excel.'
		);
		expect(db.prisma.transaction.findMany).not.toHaveBeenCalled();
	});

	it('refuses past its bound a search, which only its own read can count', async () => {
		const scan = {
			kind: 'scan',
			filters,
			collect: async () => new Array(PDF_MAX_LINES + 1).fill(stored())
		} as unknown as Scope;
		await expect(writePdf('u', scan)).rejects.toMatchObject({ status: 413 });
	});

	it('writes the words of the screen in the language of the member, and a code for a sign the font lacks', async () => {
		db.prisma.transaction.findMany.mockResolvedValue([stored()]);
		const { transactions, title, language, text, tables } = await written();
		expect({ transactions, title, language }).toEqual({
			transactions: 1,
			title: 'Transactions',
			language: 'fr'
		});
		expect(text).toEqual([
			'H1 Transactions',
			'P 1 juil. 2026',
			'P Dépenses',
			'P -12 000 VND',
			'P Revenus',
			'P 0 VND',
			'H2 1 transaction'
		]);
		expect(tables).toEqual([
			[
				['Date', 'Libellé', 'Catégorie', 'Montant'],
				['01/07/2026', 'Marché', 'Non catégorisé', '-12 000 VND']
			]
		]);
	});

	it('says that nothing matched, and « ? » for a tag that is gone', async () => {
		db.prisma.transaction.count.mockResolvedValue(0);
		const { text, tables } = await written(sql({ tagId: 'gone' }));
		expect(tables).toEqual([]);
		expect([text[1], text.at(-1)]).toEqual(['P Étiquette : ?', 'P Aucune transaction à exporter']);
	});

	it('masks in a label what the detail panel masks', async () => {
		db.prisma.transaction.findMany.mockResolvedValue([
			stored({ label: 'PRLV ASSURANCE 20261234567 Paris' })
		]);
		const { tables } = await written();
		expect(tables[0][1][1]).toBe('PRLV ASSURANCE 202… Paris');
	});

	it('leaves out the parts the member turned off, never the transactions', async () => {
		db.prisma.transaction.findMany.mockResolvedValue([
			stored(),
			stored({ id: 't2', manualCategory: null, category: { name: 'Loisirs' } })
		]);
		const whole = await written();
		expect(whole.text).toContain('H2 Par catégorie');
		db.prisma.pdfStyle.findUnique.mockResolvedValue({
			style: JSON.stringify({ ...DEFAULT_PDF_STYLE, totals: false, categories: false }),
			logoPng: null,
			font: null
		});
		const { text, tables } = await written();
		expect(text).toEqual(['H1 Transactions', 'P 1 juil. 2026', 'H2 2 transactions']);
		expect(tables).toHaveLength(1);
	});

	it('puts the member’s own title and footer, and leaves out the date and the accounts', async () => {
		db.prisma.account.findMany.mockResolvedValue([]);
		db.prisma.transaction.findMany.mockResolvedValue([
			stored(),
			stored({ id: 't2', accountId: 'b' })
		]);
		const look = (over: object) =>
			db.prisma.pdfStyle.findUnique.mockResolvedValue({
				style: JSON.stringify({ ...DEFAULT_PDF_STYLE, ...over }),
				logoPng: null,
				font: null
			});
		look({});
		const plain = await written();
		expect(plain.tables[0][0]).toEqual(['Date', 'Libellé', 'Catégorie', 'Compte', 'Montant']);
		expect(plain.artifacts.join()).toMatch(/BudgetPilot · \d/);
		look({ title: 'Compte des Lilas', footer: 'SCI des Lilas', date: false, accounts: false });
		const own = await written();
		expect([own.title, own.text[0]]).toEqual(['Compte des Lilas', 'H1 Compte des Lilas']);
		expect(own.tables[0][0]).toEqual(['Date', 'Libellé', 'Catégorie', 'Montant']);
		expect(own.artifacts).toContain('SCI des Lilas');
	});

	it('says that a character could not be drawn', async () => {
		db.prisma.transaction.findMany.mockResolvedValue([stored({ label: '東京 Ramen' })]);
		const { text, tables } = await written();
		expect(tables[0][1][1]).toBe('? Ramen');
		expect(text.filter((line) => line.includes('« ? »'))).toHaveLength(1);
	});
});
