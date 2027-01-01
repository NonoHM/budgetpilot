import { page, userEvent } from 'vitest/browser';
import { beforeEach, describe, expect, it, vi, beforeAll, afterAll } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import Page from './+page.svelte';
import type { PageData } from './$types';
import { restingColumns } from '$lib/domain/tableColumns';
import { TRANSACTION_COLUMNS } from '$lib/domain/transactionColumns';
import { TRANSACTION_NATURES } from '$lib/domain/transaction';

// A date of the current year is written without its year, so the year is pinned.
beforeAll(
	() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-15T12:00:00.000Z') })
);
afterAll(() => void vi.useRealTimers());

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

const shown = (selector: string) =>
	[...document.querySelectorAll<HTMLElement>(selector)].filter((el) => el.checkVisibility());
const sortChoices = () => shown('[role="combobox"][aria-label^="Trier"]');
const sizes = () => shown('[role="combobox"][aria-label^="Lignes par page"]');
const leaves = (text: string) =>
	shown('body *').filter((el) => el.children.length === 0 && el.textContent?.trim() === text);

describe('/transactions: order and size of the list (#1879)', () => {
	it('sorts from the titles at 1280, from the first page and with the filters kept', async () => {
		await page.viewport(1280, 800);
		await render(Page, {
			data: data({ type: 'expense', category: 'Transport' }, { page: 2 }),
			form: null
		});
		const link = (key: string) =>
			new URL(
				document.querySelector<HTMLAnchorElement>(`[data-testid="${key}-header-cell"] a`)!.href
			).searchParams;
		expect(Object.fromEntries(link('amount'))).toEqual({
			type: 'expense',
			category: 'Transport',
			sort: 'amount:asc'
		});
		// Newest first is the order at rest: a press on Date turns it round.
		expect(link('date').get('sort')).toBe('date:asc');
		expect(document.querySelector('[data-testid="date-header-cell"]')?.ariaSort).toBe('descending');
		// The titles do it all here, so no second control.
		expect(sortChoices()).toHaveLength(0);
	});

	// The width of the table depends on the window, on the open panel and on Étiquettes, which stays
	// where a page has a tag. The app's navigation takes 240 px of the window, lent here to the body.
	const LAYOUTS = [1024, 1280, 1536].flatMap((width) =>
		[false, true].flatMap((open) => [false, true].map((tagged) => ({ width, open, tagged })))
	);
	it.each(LAYOUTS)(
		'dates each row once and leaves the label room at $width (panel $open, tags $tagged)',
		async ({ width, open, tagged }) => {
			await page.viewport(width, 800);
			document.body.style.paddingLeft = '240px';
			try {
				const tags = tagged ? [{ id: 'tag', name: 'Vacances', colorToken: 'clay' }] : [];
				await render(Page, {
					data: data(
						{},
						{},
						{
							selectedTransaction: open ? SELECTED : null,
							transactions: ROWS.map((tx) => ({ ...tx, tags }))
						}
					),
					form: null
				});
				const line = document.querySelector('[data-testid="tx-row-PAUL"]')!;
				const dates = [...line.querySelectorAll('span')].filter(
					(el) => el.checkVisibility() && el.textContent?.trim() === '12 juil.'
				);
				expect(dates).toHaveLength(1);
				const head = (key: string) =>
					document.querySelector<HTMLElement>(`[data-testid="${key}-header-cell"]`)!;
				expect(head('label').getBoundingClientRect().width).toBeGreaterThanOrEqual(180);
				// The order is always at hand, and offered once: a title, or the menu.
				expect(sortChoices()).toHaveLength(head('date').checkVisibility() ? 0 : 1);
				// A tag is hidden at 1280 alone, where the open panel holds the row's tags.
				if (tagged) expect(head('tags').checkVisibility()).toBe(!(open && width === 1280));
				const table = head('label').closest('table')!;
				expect(table.scrollWidth).toBeLessThanOrEqual(table.parentElement!.clientWidth);
			} finally {
				document.body.style.paddingLeft = '';
			}
		}
	);

	it('sorts from one choice at 390, beside the pager', async () => {
		await page.viewport(390, 844);
		await render(Page, { data: data({ type: 'expense' }, { page: 2 }), form: null });
		const [choice, ...others] = sortChoices();
		expect(others).toEqual([]);
		expect(choice.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
		const [next] = shown('a, button').filter((el) => el.textContent?.trim() === 'Suivant');
		const middle = (el: Element) => {
			const { top, bottom } = el.getBoundingClientRect();
			return (top + bottom) / 2;
		};
		expect(Math.abs(middle(choice) - middle(next))).toBeLessThanOrEqual(1);
		// The two arrows and the page number stay one control.
		const [previous] = shown('a, button').filter((el) => el.textContent?.trim() === 'Précédent');
		expect(
			next.getBoundingClientRect().right - previous.getBoundingClientRect().left
		).toBeLessThanOrEqual(160);
		await userEvent.click(choice);
		await userEvent.click(page.getByRole('option', { name: 'Dépenses d’abord' }));
		const [[href, options]] = goto.mock.calls;
		expect(href).toBe('/transactions?type=expense&sort=amount%3Aasc');
		expect(options).toEqual({ reset: false });
	});

	it('heads the days at 390 only while the rows follow them, and dates each row otherwise', async () => {
		await page.viewport(390, 844);
		const byDate = await render(Page, { data: data({ sort: 'date:asc' }), form: null });
		expect(leaves('12 juillet').length).toBeGreaterThan(0);
		expect(leaves('12 juil.')).toHaveLength(0);
		byDate.unmount();
		await render(Page, { data: data({ sort: 'amount:asc' }), form: null });
		expect(leaves('12 juillet')).toHaveLength(0);
		expect(leaves('12 juil.')).toHaveLength(2);
	});

	it.each([390, 1280])('offers the rows per page once, at %i, past 25 results', async (width) => {
		await page.viewport(width, 844);
		const long = await render(Page, { data: data(), form: null });
		expect(sizes()).toHaveLength(1);
		long.unmount();
		// 26 rows on one page of 50: no page to turn, and the way back to 25 stays.
		const one = { pageSize: 50, totalTransactions: 26, totalPages: 1, hasNext: false };
		const wide = await render(Page, { data: data({}, one), form: null });
		expect(sizes()).toHaveLength(1);
		wide.unmount();
		await render(Page, { data: data({}, { ...one, totalTransactions: 25 }), form: null });
		expect(sizes()).toHaveLength(0);
	});

	it.each([390, 1280])('leaves the pile to classify its own order, at %i', async (width) => {
		await page.viewport(width, 844);
		await render(Page, { data: data({ type: 'classify' }), form: null });
		expect(sizes()).toHaveLength(0);
		expect(sortChoices()).toHaveLength(0);
		expect(document.querySelector('[aria-sort]')).toBeNull();
	});

	// #1917: above 100,000 transactions the proposed transfers come after the page.
	it('asks for the proposed transfers again after each load', async () => {
		const asked = vi.fn(async () => Response.json({ pairs: [], total: 0, ambiguousCount: 0 }));
		vi.stubGlobal('fetch', asked);
		try {
			const late = () => ({ ...data(), transferProposals: null });
			const { rerender } = await render(Page, { data: late(), form: null });
			await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(1));
			await rerender({ data: late() });
			await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(2));
		} finally {
			vi.unstubAllGlobals();
		}
	});
});
