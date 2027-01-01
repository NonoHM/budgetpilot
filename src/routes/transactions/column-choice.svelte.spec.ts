import { page } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import Page from './+page.svelte';
import type { PageData } from './$types';
import { restingColumns } from '$lib/domain/tableColumns';
import { TRANSACTION_COLUMNS } from '$lib/domain/transactionColumns';
import { TRANSACTION_NATURES } from '$lib/domain/transaction';

const { goto } = vi.hoisted(() => ({ goto: vi.fn() }));
vi.mock('$app/navigation', async () => ({
	...(await import('$lib/testing/navigationStub')),
	goto
}));
beforeEach(() => void goto.mockClear());

// Tests run in `fr` (pinned cookie), so literals are French.
const row = (id: string, date: string, amountCents: number) => ({
	id,
	date,
	label: id,
	payee: id,
	category: 'Transport',
	importedCategory: 'Transport',
	manualCategory: null,
	isManualCategory: false,
	nature: 'spending',
	natureSource: 'default',
	manualNature: null,
	amountCents,
	currency: 'EUR',
	exponent: 2,
	type: 'expense',
	source: 'csv',
	tags: [],
	splitIndicator: null,
	linkedAccount: null,
	matchedCategoryAllocation: null,
	suggestion: null,
	receiptCount: 0,
	accountId: 'account-1',
	note: null
});
const ROWS = [
	row('PAUL', '2026-07-12', -900),
	row('LIDL', '2026-07-10', -500),
	row('UBER', '2026-07-12', -100)
];

const data = (
	filters: Record<string, string> = {},
	pagination: Record<string, unknown> = {},
	rest: Record<string, unknown> = {}
) =>
	({
		user: { email: 'test@example.com', role: 'USER' },
		transactions: ROWS,
		selectedTransaction: null,
		accounts: [],
		allTags: [],
		selectedSuggestion: null,
		categoryOptions: ['Transport'],
		splitCategoryOptions: [],
		categories: [{ id: 'cat-transport', name: 'Transport' }],
		categoryColors: {},
		hasNoTransactions: false,
		columns: restingColumns(TRANSACTION_COLUMNS),
		natureOptions: TRANSACTION_NATURES,
		splitFilterAvailable: false,
		splitCounts: null,
		filters: {
			q: '',
			qMode: 'contains',
			type: 'all',
			category: '',
			from: '',
			to: '',
			importBatchId: '',
			ids: '',
			tag: '',
			split: 'all',
			account: '',
			sort: '',
			...filters
		},
		filteredTotals: { incomeCents: 0, expenseCents: 1500 },
		converted: { count: 0, currencies: [] },
		leftOut: { count: 0, currencies: [] },
		queryError: false,
		dateRangeError: false,
		pagination: {
			page: 1,
			pageSize: 25,
			totalTransactions: 60,
			totalPages: 3,
			hasPrevious: false,
			hasNext: true,
			...pagination
		},
		uncategorizedCount: 0,
		classifyStackIds: [],
		transferProposals: { pairs: [], ambiguousCount: 0 },
		transferPartner: null,
		tagCounts: null,
		selectedReceipts: [],
		waitingReceipts: { total: 0, receipts: [] },
		receiptMaxBytes: 10_000_000,
		tagScopeTotal: 0,
		bulkFallback: null,
		manualEntryCurrency: 'EUR',
		todayIso: '2026-07-17',
		...rest
	}) as unknown as PageData;

const SELECTED = {
	...ROWS[0],
	notes: null,
	bankOperationType: null,
	bankFields: [],
	account: null,
	importBatch: null,
	reference: null,
	dedupeKey: null,
	subcategory: '',
	createdAt: '2026-06-22T10:00:00.000Z',
	updatedAt: '2026-06-22T10:00:00.000Z'
};

const titles = () =>
	[...document.querySelectorAll<HTMLElement>('thead th')]
		.filter((th) => th.checkVisibility())
		.map((th) => th.dataset.testid?.replace('-header-cell', ''));
const width = (key: string) =>
	Math.round(
		document.querySelector(`[data-testid="${key}-header-cell"]`)!.getBoundingClientRect().width
	);
const cell = (key: string) =>
	document.querySelector<HTMLElement>(`tbody tr [data-testid="${key}-cell"]`)?.innerText.trim();
const kept = () => document.cookie.match(/bp-columns-transactions=([^;]*)/)?.[1];
const menu = () => page.getByRole('button', { name: 'Colonnes', exact: true });
const visible = (selector: string) =>
	[...document.querySelectorAll<HTMLElement>(selector)].filter((el) => el.checkVisibility());
const ACCOUNTS = [{ id: 'account-1', name: 'Compte joint' }];
/** The app's navigation takes 240 px of the window, lent here to the body. */
async function open(at: number, rest: Record<string, unknown> = {}) {
	await page.viewport(at, 900);
	document.body.style.paddingLeft = at < 1024 ? '' : '240px';
	return render(Page, {
		data: data({}, {}, { accounts: ACCOUNTS, ...rest }),
		form: null
	});
}

afterEach(() => {
	document.body.style.paddingLeft = '';
	document.cookie = 'bp-columns-transactions=; path=/; max-age=0';
});

describe('/transactions: the columns a member chooses (#1879)', () => {
	it('draws the columns the server read, in their order, with what each one says', async () => {
		await open(1536, {
			columns: ['amount', 'account', 'nature', 'note', 'label'],
			transactions: [{ ...ROWS[0], note: 'Avec Marc' }]
		});
		expect(titles()).toEqual(['amount', 'account', 'nature', 'note', 'label']);
		expect([cell('account'), cell('note')]).toEqual(['Compte joint', 'Avec Marc']);
		expect(cell('nature')).toBe('Dépense réelle');
		expect(width('label')).toBeGreaterThanOrEqual(180);
	});

	it('names the nature of the part shown, on a split row', async () => {
		const part = { ...ROWS[0], nature: 'income' };
		await open(1536, {
			columns: ['label', 'nature', 'amount'],
			transactions: [
				{
					...part,
					splitIndicator: {
						dominantCategory: 'Maison',
						dominantNature: 'spending',
						otherCategoryCount: 1,
						partCount: 2,
						parts: []
					}
				}
			]
		});
		expect(cell('nature')).toBe('Dépense réelle');
	});

	it('keeps in the browser what the menu changes, and nothing once it is back at rest', async () => {
		await open(1536);
		expect(titles()).toEqual(['date', 'label', 'category', 'tags', 'amount']);
		await menu().click();
		await page.getByRole('list').getByText('Compte').click();
		await expect.poll(titles).toEqual(['date', 'label', 'category', 'tags', 'account', 'amount']);
		expect(kept()).toBe('date.label.category.tags.account.amount');
		await page.getByRole('button', { name: 'Rétablir les colonnes' }).click();
		await expect.poll(titles).toEqual(['date', 'label', 'category', 'tags', 'amount']);
		expect(kept() ?? '').toBe('');
	});

	it('moves a column by its title, taken by the link that sorts', async () => {
		await open(1536);
		const box = (key: string) =>
			document.querySelector(`[data-testid="${key}-header-cell"]`)!.getBoundingClientRect();
		const fire = (target: EventTarget, type: string, clientX: number) =>
			target.dispatchEvent(
				new PointerEvent(type, { bubbles: true, cancelable: true, isPrimary: true, clientX })
			);
		const to = box('date').left + 5;
		fire(document.querySelector('[data-testid="amount-header-cell"] a')!, 'pointerdown', 1500);
		fire(window, 'pointermove', to);
		fire(window, 'pointerup', to);
		await expect.poll(titles).toEqual(['amount', 'date', 'label', 'category', 'tags']);
		expect(kept()).toBe('amount.date.label.category.tags');
	});

	// The sort menu stands in for the Date title, and no day is written where none was asked for.
	it('keeps the sort by date within reach once the Date column is hidden', async () => {
		await open(1536, { columns: ['label', 'category', 'tags', 'amount'] });
		expect(titles()).not.toContain('date');
		expect(visible('[role="combobox"][aria-label^="Trier"]')).toHaveLength(1);
		expect(visible('table [data-testid="row-date"]')).toHaveLength(0);
	});

	it.each([1024, 1280, 1536])(
		'leaves the label 180 px at %i with every column, and scrolls inside the card',
		async (at) => {
			await open(at, { columns: TRANSACTION_COLUMNS.all });
			expect(width('label')).toBeGreaterThanOrEqual(180);
			// What stands under the rows stays in sight while they scroll.
			const scroller = document.querySelector('thead')!.closest('.overflow-x-auto')!;
			expect(scroller.scrollWidth > scroller.clientWidth).toBe(true);
			expect(scroller.querySelector('[role="combobox"], nav')).toBeNull();
			expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(at);
		}
	);

	it('gives the open panel the room of the columns added, which it holds itself', async () => {
		await open(1280, { columns: TRANSACTION_COLUMNS.all, selectedTransaction: SELECTED });
		const left = titles();
		for (const key of TRANSACTION_COLUMNS.extra) expect(left).not.toContain(key);
		expect(width('label')).toBeGreaterThanOrEqual(180);
	});

	it('says in the menu that a column has no room beside the panel', async () => {
		await open(1280, {
			columns: ['date', 'label', 'account', 'amount'],
			selectedTransaction: SELECTED
		});
		await menu().click();
		const row = (key: string) =>
			document.querySelector<HTMLElement>(`[data-column="${key}"]`)?.innerText;
		await expect.poll(() => row('account')).toContain('Pas assez de place');
		expect(row('label')).not.toContain('Pas assez de place');
	});

	it('keeps the page in its width at 1024 with a filter, tags and pages', async () => {
		await page.viewport(1024, 900);
		document.body.style.paddingLeft = '240px';
		await render(Page, {
			data: data(
				{ category: 'Transport', type: 'expense' },
				{
					hasPrevious: true,
					hasNext: true,
					totalTransactions: 1_234_567,
					totalPages: 49_383,
					page: 24_000
				},
				{
					accounts: ACCOUNTS,
					allTags: [{ id: 'tag', name: 'Vacances', colorToken: 'clay' }],
					transactions: [
						{ ...ROWS[0], tags: [{ id: 'tag', name: 'Vacances', colorToken: 'clay' }] }
					]
				}
			),
			form: null
		});
		expect(visible('[role="combobox"][aria-label^="Trier"]')).toHaveLength(1);
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(1024);
	});

	it('offers no menu on a phone, nor in an empty list', async () => {
		const phone = await open(390);
		expect(visible('button').some((b) => b.innerText.trim() === 'Colonnes')).toBe(false);
		phone.unmount();
		await open(1280, { transactions: [] });
		expect(visible('button').some((b) => b.innerText.trim() === 'Colonnes')).toBe(false);
	});
});
