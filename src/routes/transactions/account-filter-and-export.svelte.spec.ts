import { page, userEvent } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import Page from './+page.svelte';
import type { PageData } from './$types';
import { restingColumns } from '$lib/domain/tableColumns';
import { TRANSACTION_COLUMNS } from '$lib/domain/transactionColumns';
import { TRANSACTION_NATURES } from '$lib/domain/transaction';

const goto = vi.hoisted(() => vi.fn());
vi.mock('$app/navigation', async () => ({
	...(await import('$lib/testing/navigationStub')),
	goto
}));

/** The Account filter of the list, and the export dialog its arrow opens. */

function baseData(overrides: Record<string, unknown> = {}): PageData {
	return {
		user: { email: 'test@example.com', role: 'USER' as const },
		baseDenomination: { currency: 'EUR', exponent: 2 },
		transactions: [],
		selectedTransaction: null,
		selectedSuggestion: null,
		categoryOptions: ['Alimentation', 'Voyages'],
		splitCategoryOptions: [],
		categories: [
			{ id: 'cat-alimentation', name: 'Alimentation' },
			{ id: 'cat-voyages', name: 'Voyages' }
		],
		accounts: [],
		allTags: [{ id: 'tag-1', name: 'Portugal', colorToken: 'clay' as const }],
		categoryColors: {},
		hasNoTransactions: false,
		columns: restingColumns(TRANSACTION_COLUMNS),
		natureOptions: TRANSACTION_NATURES,
		splitFilterAvailable: false,
		splitCounts: null,
		filters: {
			q: '',
			qMode: 'contains' as const,
			type: 'all',
			category: '',
			from: '',
			to: '',
			importBatchId: '',
			ids: '',
			tag: '',
			split: 'all',
			account: '',
			sort: ''
		},
		filteredTotals: { incomeCents: 0, expenseCents: 0 },
		converted: { count: 0, currencies: [] },
		leftOut: { count: 0, currencies: [] },
		queryError: false,
		dateRangeError: false,
		pagination: {
			page: 1,
			pageSize: 25,
			totalTransactions: 0,
			totalPages: 1,
			hasPrevious: false,
			hasNext: false
		},
		uncategorizedCount: 0,
		classifyStackIds: [],
		transferProposals: { pairs: [], total: 0, ambiguousCount: 0 },
		transferPartner: null,
		tagCounts: null,
		selectedReceipts: [],
		waitingReceipts: { total: 0, receipts: [] },
		receiptMaxBytes: 10_000_000,
		tagScopeTotal: 0,
		bulkFallback: null,
		manualEntryCurrency: 'EUR',
		todayIso: '2026-06-17',
		...overrides
	};
}

const accounts = [
	{ id: 'account-1', name: 'Compte joint' },
	{ id: 'account-2', name: 'Livret A' }
];
const filtered = (filters: Record<string, string>, more = {}) =>
	baseData({ accounts, ...more, filters: { ...baseData().filters, ...filters } });
const show = (data: PageData) => render(Page, { data, form: null });
const desktop = () => page.viewport(1280, 800);
const mobile = () => page.viewport(390, 844);
const lastAddress = () => goto.mock.calls.at(-1)?.[0];

beforeEach(() => goto.mockReset());
afterEach(() => vi.unstubAllGlobals());

describe('the account filter', () => {
	it('is not offered with one account', async () => {
		await desktop();
		await show(baseData({ accounts: accounts.slice(0, 1) }));
		expect(page.getByRole('button', { name: 'Compte', exact: true }).elements()).toEqual([]);
	});

	it('narrows the list from the bar, and keeps the other filters', async () => {
		await desktop();
		await show(filtered({ category: 'Voyages' }));
		await page.getByRole('button', { name: 'Compte', exact: true }).click();
		await page.getByRole('option', { name: 'Livret A' }).click();
		expect(lastAddress()).toBe('/transactions?category=Voyages&account=account-2');
	});

	it('names the account in force and clears it alone', async () => {
		await desktop();
		await show(filtered({ category: 'Voyages', account: 'account-2' }));
		await expect
			.element(page.getByRole('button', { name: 'Compte : Livret A' }).first())
			.toBeVisible();
		await page.getByRole('button', { name: 'Retirer le filtre par Compte' }).first().click();
		expect(lastAddress()).toBe('/transactions?category=Voyages');
	});

	it('stays in the sheet at 390 until it is set', async () => {
		await mobile();
		await show(filtered({}));
		expect(page.getByRole('button', { name: 'Compte', exact: true }).elements()).toEqual([]);
		await page.getByRole('button', { name: 'Filtres' }).click();
		await page.getByRole('button', { name: /Compte\s*Tous les comptes/ }).click();
		await page.getByRole('dialog', { name: 'Compte' }).getByText('Compte joint').click();
		expect(lastAddress()).toBe('/transactions?account=account-1');
	});

	it('shows at 390 once set, and counts in the badge', async () => {
		await mobile();
		await show(filtered({ account: 'account-1' }));
		await expect.element(page.getByRole('button', { name: 'Compte : Compte joint' })).toBeVisible();
		await expect.element(page.getByRole('button', { name: /Filtres.*1/ })).toBeVisible();
	});

	it('is a filter like the others: it opens bulk tagging and the way back', async () => {
		await desktop();
		await show(
			filtered(
				{ account: 'account-1' },
				{ pagination: { ...baseData().pagination, totalTransactions: 3 } }
			)
		);
		await page.getByTestId('bulk-tag-trigger').first().click();
		await expect
			.element(page.getByRole('dialog').getByText('Compte : Compte joint').first())
			.toBeInTheDocument();
	});
});

describe('the export arrow', () => {
	const total = (totalTransactions: number) => ({
		pagination: { ...baseData().pagination, totalTransactions }
	});
	const arrow = () => page.getByRole('link', { name: 'Exporter' });

	it('keeps its address, for a page without JavaScript', async () => {
		await desktop();
		await show(filtered({ account: 'account-1' }, total(3)));
		await expect.element(arrow()).toHaveAttribute('href', '/transactions/export?account=account-1');
	});

	it('opens the dialog on the list as it is filtered, and asks the server for that list', async () => {
		const asked: string[] = [];
		vi.stubGlobal('fetch', async (address: string) => {
			asked.push(String(address));
			return new Response('{}', { status: 429, headers: { 'content-type': 'application/json' } });
		});
		await desktop();
		await show(filtered({ account: 'account-1', type: 'expense', tag: 'tag-1' }, total(3)));
		await arrow().click();
		const dialog = page.getByRole('dialog', { name: 'Exporter' });
		await expect.element(dialog.getByText('3 transactions', { exact: true })).toBeVisible();
		await expect
			.element(dialog.getByText('Dépenses · Compte joint · Étiquette : Portugal'))
			.toBeVisible();
		await dialog.getByRole('button', { name: /Exporter/ }).click();
		await expect
			.poll(() => asked)
			.toEqual([
				'/transactions/export/count?tag=tag-1&account=account-1&type=expense',
				'/transactions/export?tag=tag-1&account=account-1&type=expense&format=xlsx'
			]);
	});

	it('gives the focus back to the arrow', async () => {
		await desktop();
		await show(filtered({}, total(3)));
		await arrow().click();
		await expect.element(page.getByRole('dialog')).toBeVisible();
		await userEvent.keyboard('{Escape}');
		await expect.element(arrow()).toHaveFocus();
	});
});
