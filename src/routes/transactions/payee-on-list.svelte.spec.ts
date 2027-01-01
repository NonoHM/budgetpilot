import { page } from 'vitest/browser';
import { restingColumns } from '$lib/domain/tableColumns';
import { TRANSACTION_COLUMNS } from '$lib/domain/transactionColumns';
import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import Page from './+page.svelte';
import type { PageData } from './$types';
import { TRANSACTION_NATURES } from '$lib/domain/transaction';
import * as m from '$lib/paraglide/messages';

/**
 * The clean payee name on /transactions (#1520), on each surface separately: the list rows of the
 * desktop table and of the mobile cards, and the detail heading with the raw bank label under it.
 * The cleaning itself is proven in domain/payee.spec.ts; this proves the page reads it.
 */

const TX = {
	id: 'tx-1',
	date: '2026-06-22',
	label: 'CB CARREFOUR 1234 PARIS 03/12',
	payee: 'Carrefour',
	amountCents: -5210,
	currency: 'EUR',
	exponent: 2,
	type: 'expense' as const,
	category: 'Restaurants',
	importedCategory: 'Restaurants',
	manualCategory: null,
	isManualCategory: false,
	nature: 'spending' as const,
	manualNature: null,
	natureSource: 'category' as const,
	source: 'manual' as const,
	splitIndicator: null,
	linkedAccount: null,
	matchedCategoryAllocation: null,
	suggestion: null,
	receiptCount: 0,
	accountId: 'account-1',
	note: null,
	tags: []
};

function baseData(overrides: Record<string, unknown> = {}): PageData {
	return {
		user: { email: 'test@example.com', role: 'USER' as const },
		baseDenomination: { currency: 'EUR', exponent: 2 },
		transactions: [TX],
		selectedTransaction: null,
		selectedSuggestion: null,
		categoryOptions: ['Restaurants'],
		splitCategoryOptions: [],
		categories: [{ id: 'cat-restaurants', name: 'Restaurants' }],
		accounts: [],
		allTags: [],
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
		filteredTotals: { incomeCents: 0, expenseCents: 5210 },
		converted: { count: 0, currencies: [] },
		leftOut: { count: 0, currencies: [] },
		queryError: false,
		dateRangeError: false,
		pagination: {
			page: 1,
			pageSize: 25,
			totalTransactions: 1,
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

/** The detail payload the server sends for a selected row. */
function selected(overrides: Record<string, unknown> = {}) {
	return baseData({
		selectedTransaction: {
			...TX,
			manualCategory: null,
			manualNature: null,
			notes: null,
			bankOperationType: null,
			bankFields: [],
			account: null,
			importBatch: null,
			reference: null,
			dedupeKey: null,
			createdAt: '2026-06-22T10:00:00.000Z',
			updatedAt: '2026-06-22T10:00:00.000Z'
		},
		...overrides
	});
}

const RAW = 'CB CARREFOUR 1234 PARIS 03/12';
// What a screen reader hears: the line is named, so it is not two unlabelled strings in a row.
const RAW_LINE = () => `${m.transactions_table_label()}: ${RAW}`;

describe('the clean payee name on /transactions', () => {
	it('desktop list: the row reads the payee, not the bank label', async () => {
		expect.assertions(2);
		await page.viewport(1280, 800);
		await render(Page, { data: baseData(), form: null });

		const table = page.getByRole('table');
		await expect.element(table.getByText('Carrefour', { exact: true })).toBeInTheDocument();
		expect(table.getByText(RAW, { exact: true }).elements()).toHaveLength(0);
	});

	it('mobile list: the card reads the payee, and its avatar takes the payee initials', async () => {
		expect.assertions(2);
		await page.viewport(390, 844);
		const { container } = await render(Page, { data: baseData(), form: null });

		const row = container.querySelector('#tx-row-tx-1') as HTMLElement;
		expect(row.querySelector('p.truncate')?.textContent?.trim()).toBe('Carrefour');
		expect(row.textContent).not.toContain(RAW);
	});

	it('desktop detail: the heading reads the payee and the bank label sits right under it', async () => {
		expect.assertions(2);
		await page.viewport(1280, 800);
		const { container } = await render(Page, { data: selected(), form: null });

		const detail = container.querySelector(
			'aside[data-testid="transaction-detail"]'
		) as HTMLElement;
		expect(detail.querySelector('p.font-semibold')?.textContent?.trim()).toBe('Carrefour');
		expect(detail.querySelector('[data-testid="raw-label"]')?.textContent?.trim()).toBe(RAW_LINE());
	});

	it('detail: no second line when the label has nothing to clean', async () => {
		expect.assertions(2);
		await page.viewport(1280, 800);
		const plain = selected();
		plain.selectedTransaction = {
			...plain.selectedTransaction!,
			label: 'Carrefour',
			payee: 'Carrefour'
		};
		const { container } = await render(Page, { data: plain, form: null });

		const detail = container.querySelector(
			'aside[data-testid="transaction-detail"]'
		) as HTMLElement;
		expect(detail.querySelector('p.font-semibold')?.textContent?.trim()).toBe('Carrefour');
		expect(detail.querySelectorAll('[data-testid="raw-label"]')).toHaveLength(0);
	});

	// A label that only changed case says nothing new: « PAUL » under « Paul » repeats the heading.
	it('detail: no second line when only the case changed', async () => {
		expect.assertions(1);
		await page.viewport(1280, 800);
		const shouted = selected();
		shouted.selectedTransaction = { ...shouted.selectedTransaction!, label: 'PAUL', payee: 'Paul' };
		const { container } = await render(Page, { data: shouted, form: null });

		const detail = container.querySelector(
			'aside[data-testid="transaction-detail"]'
		) as HTMLElement;
		expect(detail.querySelectorAll('[data-testid="raw-label"]')).toHaveLength(0);
	});

	it('mobile sheet: the heading reads the payee, the bank label under it', async () => {
		expect.assertions(2);
		await page.viewport(390, 844);
		await render(Page, { data: selected(), form: null });

		const sheet = page.getByRole('dialog', { name: 'Carrefour' });
		await expect.element(sheet.getByText('Carrefour', { exact: true })).toBeInTheDocument();
		await expect.element(sheet.getByTestId('raw-label')).toHaveTextContent(RAW_LINE());
	});
});
