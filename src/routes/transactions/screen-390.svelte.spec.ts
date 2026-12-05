import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import Page from './+page.svelte';
import type { PageData } from './$types';
import { TRANSACTION_NATURES } from '$lib/domain/transaction';

// Wave 0 (#1295), audit « Transactions ». Tests run in `fr` (pinned cookie), so literals are French.
const ROW = {
	id: 'tx-yen',
	date: '2026-06-12',
	label: 'KONBINI',
	category: 'Transport',
	importedCategory: 'Transport',
	manualCategory: null,
	isManualCategory: false,
	nature: 'spending',
	natureSource: 'default',
	manualNature: null,
	amountCents: -4290,
	currency: 'EUR',
	exponent: 2,
	type: 'expense',
	source: 'csv',
	tags: [],
	splitIndicator: null,
	linkedAccount: null,
	matchedCategoryAllocation: null,
	suggestion: null
};

const data = {
	user: { email: 'test@example.com', role: 'USER' },
	transactions: [
		{ ...ROW, id: 'a', date: '2026-06-12', label: 'PAUL' },
		{ ...ROW, id: 'b', date: '2026-06-12', label: 'UBER' },
		{ ...ROW, id: 'c', date: '2026-06-10', label: 'LIDL' }
	],
	selectedTransaction: null,
	allTags: [],
	selectedSuggestion: null,
	categoryOptions: ['Transport'],
	splitCategoryOptions: [],
	categories: [{ id: 'cat-transport', name: 'Transport' }],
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
		split: 'all'
	},
	filteredTotals: { incomeCents: 0, expenseCents: 0 },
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
		hasNext: true
	},
	uncategorizedCount: 0,
	classifyStackIds: [],
	transferProposals: { pairs: [], ambiguousCount: 0 },
	transferPartner: null,
	tagCounts: null,
	tagScopeTotal: 0,
	bulkFallback: null,
	todayIso: '2026-06-17'
} as unknown as PageData;

/** Visible leaf elements whose own text is exactly `text`: each width has its own tree. */
function visibleLeaves(text: string): Element[] {
	return [...document.querySelectorAll('body *')].filter(
		(el) => el.children.length === 0 && el.textContent?.trim() === text && el.checkVisibility()
	);
}

describe('/transactions at 390 (#1295)', () => {
	it('heads each day once, in list order', async () => {
		await page.viewport(390, 844);
		await render(Page, { data, form: null });
		expect(visibleLeaves('12 juin')).toHaveLength(1);
		expect(visibleLeaves('10 juin')).toHaveLength(1);
		const [first] = visibleLeaves('12 juin');
		const [second] = visibleLeaves('10 juin');
		expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});

	// Owner 2026-12-05: a pager only under 25 cards meant scrolling to the bottom to turn the page.
	// One full-width pager row above the list and one under it, each with 44 px buttons and where
	// the reader is (« 1 / 3 »). Separates the bottom-only pager (one copy) from this one (two).
	it('puts a full-width pager above the list and under it', async () => {
		await page.viewport(390, 844);
		await render(Page, { data, form: null });
		const next = visibleLeaves('Suivant');
		expect(next).toHaveLength(2);
		const [firstRow] = visibleLeaves('PAUL');
		const [lastRow] = visibleLeaves('LIDL');
		expect(
			next[0].compareDocumentPosition(firstRow) & Node.DOCUMENT_POSITION_FOLLOWING
		).toBeTruthy();
		expect(
			lastRow.compareDocumentPosition(next[1]) & Node.DOCUMENT_POSITION_FOLLOWING
		).toBeTruthy();
		expect(visibleLeaves('1 / 3')).toHaveLength(2);
		for (const label of next) {
			const button = label.closest('a, button')!;
			expect(button.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
			expect(button.parentElement!.getBoundingClientRect().width).toBeGreaterThan(350);
		}
	});

	it('calls the search submit « Chercher », apart from « Filtres »', async () => {
		await page.viewport(390, 844);
		await render(Page, { data, form: null });
		expect(visibleLeaves('Filtrer')).toHaveLength(0);
		expect(visibleLeaves('Chercher')).toHaveLength(1);
	});

	it('puts every tab inside a tablist (axe aria-required-parent)', async () => {
		await page.viewport(390, 844);
		const { container } = await render(Page, { data, form: null });
		const tabs = [...container.querySelectorAll('[role="tab"]')];
		expect(tabs.length).toBeGreaterThan(0);
		expect(tabs.filter((tab) => !tab.closest('[role="tablist"]'))).toHaveLength(0);
	});
});

describe('/transactions rows (#1295)', () => {
	for (const [width, height] of [
		[390, 844],
		[1280, 800]
	]) {
		it(`leave the type to the category at ${width}: no « Dépense réelle » under each row`, async () => {
			await page.viewport(width, height);
			await render(Page, { data, form: null });
			expect(visibleLeaves('Transport').length).toBeGreaterThan(0);
			const natures = [...document.querySelectorAll('body *')].filter(
				(el) =>
					el.children.length === 0 &&
					/Dépense réelle/.test(el.textContent ?? '') &&
					el.checkVisibility()
			);
			expect(natures).toHaveLength(0);
		});
	}
});

describe('/transactions export action (#1295)', () => {
	// Icon only, owner ruling 2026-12-04: the download arrow is the convention (Claude, Google
	// Drive); the name lives in aria-label and title, so a reader and a hover still get the word.
	it('shows a download icon alone, named « Exporter » for assistive tech and on hover', async () => {
		await page.viewport(390, 844);
		await render(Page, { data, form: null });
		const link = page.getByRole('link', { name: 'Exporter', exact: true }).element();
		expect(link.textContent?.trim()).toBe('');
		expect(link.getAttribute('title')).toBe('Exporter');
		const icon = link.querySelector('svg');
		expect(icon).not.toBeNull();
		expect(icon!.getAttribute('aria-hidden')).toBe('true');
		const box = link.getBoundingClientRect();
		expect(box.width).toBeGreaterThanOrEqual(44);
		expect(box.height).toBeGreaterThanOrEqual(44);
	});
});

describe('/transactions summary at 390 (#1295)', () => {
	// Owner 2026-12-05: the totals were 12 px on a phone. 14 px at 390, the desktop card keeps 12.
	for (const [width, size] of [
		[390, '14px'],
		[1280, '12px']
	] as const) {
		it(`sets the totals at ${size} at ${width}`, async () => {
			await page.viewport(width, 844);
			await render(Page, { data, form: null });
			const totals = [
				...document.querySelectorAll<HTMLElement>('[data-testid="filtered-totals"]')
			].find((el) => el.checkVisibility())!;
			expect(getComputedStyle(totals).fontSize).toBe(size);
		});
	}

	// Owner 2026-12-04, « be airy »: the count, two totals and a pager were packed into one row,
	// the totals stacked in 12 px beside two small buttons. The pager already sits under the list;
	// the summary gets the full width, as the desktop card does.
	it('gives the count and totals the full width', async () => {
		await page.viewport(390, 844);
		await render(Page, {
			data: {
				...data,
				pagination: {
					...data.pagination,
					page: 1,
					totalPages: 2,
					hasPrevious: false,
					hasNext: true
				}
			},
			form: null
		});
		const count = [...document.querySelectorAll<HTMLElement>('[data-testid="summary-count"]')].find(
			(el) => el.checkVisibility()
		)!;
		const row = count.parentElement!;
		expect(row.getBoundingClientRect().width).toBeGreaterThan(350);
	});
});
