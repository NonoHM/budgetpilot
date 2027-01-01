import { page } from 'vitest/browser';
import { restingColumns } from '$lib/domain/tableColumns';
import { TRANSACTION_COLUMNS } from '$lib/domain/transactionColumns';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import Page from './+page.svelte';
import type { PageData } from './$types';
import { TRANSACTION_NATURES } from '$lib/domain/transaction';

/**
 * #1451: a row's amount is formatted in the row's own pair, never the default. A yen row at
 * exponent 0 reads « -4 290 ¥ », not « -42,90 € ».
 */
const YEN_ROW = {
	id: 'tx-yen',
	date: '2026-06-12',
	label: 'KONBINI',
	payee: 'KONBINI',
	category: 'Transport',
	importedCategory: 'Transport',
	manualCategory: null,
	isManualCategory: false,
	nature: 'spending',
	natureSource: 'default',
	manualNature: null,
	amountCents: -4290,
	currency: 'JPY',
	exponent: 0,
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
};

const data = {
	user: { email: 'test@example.com', role: 'USER' },
	transactions: [YEN_ROW],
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
	todayIso: '2026-06-17'
} as unknown as PageData;

describe('/transactions row — the row own currency (#1451)', () => {
	it('formats a yen row in yen, with no decimals', async () => {
		await page.viewport(1280, 800);
		await render(Page, { data, form: null });

		const table = page.getByRole('table');
		await expect
			.element(table.getByText(/^[-−]4[\s\u202f\u00a0]?290[\s\u202f\u00a0]*(¥|￥|JPY)$/))
			.toBeInTheDocument();
		expect(table.element().textContent).not.toMatch(/42,90/);
	});
});
