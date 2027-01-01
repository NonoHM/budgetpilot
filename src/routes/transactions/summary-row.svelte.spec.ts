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
import { formatCents } from '$lib/domain/budget';
import { MAX_BULK_TAG_TRANSACTIONS } from '$lib/domain/tags';

/**
 * The summary row (design sections 5 and 8).
 *
 * Two rows, one function each: you filter above, you read what the filter gave and act on it
 * below. The row is ALWAYS rendered — it carries the totals, which a user has today with no filter
 * at all and must not lose. Only "Réinitialiser les filtres" and the bulk trigger are conditional.
 * That is a correction after arbitration: making the row itself conditional would have removed the
 * amounts from the unfiltered view.
 *
 * The bulk trigger descends into this row, against the wall of the number defining its scope.
 * Placed among four filter controls it read as a fifth filter.
 */

function baseData(overrides: Record<string, unknown> = {}): PageData {
	return {
		user: { email: 'test@example.com', role: 'USER' as const },
		baseDenomination: { currency: 'EUR', exponent: 2 },
		transactions: [],
		selectedTransaction: null,
		selectedSuggestion: null,
		categoryOptions: ['Voyages'],
		splitCategoryOptions: [],
		categories: [{ id: 'cat-voyages', name: 'Voyages' }],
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
		filteredTotals: { incomeCents: 426000, expenseCents: 341890 },
		converted: { count: 0, currencies: [] },
		leftOut: { count: 0, currencies: [] },
		queryError: false,
		dateRangeError: false,
		pagination: {
			page: 1,
			pageSize: 25,
			totalTransactions: 142,
			totalPages: 6,
			hasPrevious: false,
			hasNext: true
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

/** A filtered state: one dimension active, six results. */
function filtered(overrides: Record<string, unknown> = {}) {
	const base = baseData();
	return baseData({
		filters: { ...base.filters, category: 'Voyages' },
		pagination: { ...base.pagination, totalTransactions: 6, totalPages: 1, hasNext: false },
		...overrides
	});
}

function summaryRegions(container: HTMLElement): HTMLElement[] {
	return [...container.querySelectorAll<HTMLElement>('[data-testid="filtered-totals"]')];
}

function bulkTriggers(container: HTMLElement): HTMLButtonElement[] {
	return [...container.querySelectorAll<HTMLButtonElement>('[data-testid="bulk-tag-trigger"]')];
}

describe('summary row', () => {
	it('is rendered with no filter at all, carrying the totals a user has today', async () => {
		expect.assertions(2);
		await page.viewport(1280, 800);
		const { container } = await render(Page, { data: baseData(), form: null });

		// One totals card for every width (#1877); the count is drawn once per surface.
		expect(summaryRegions(container)).toHaveLength(1);
		// EXACT text, not a substring. The old count read "142 transactions, page 1", which
		// contains "142 transactions" — so a substring assertion could not tell the new wording
		// from the one it replaces, and passed against the unmodified page.
		expect(
			[...container.querySelectorAll('[data-testid="summary-count"]')].map((el) =>
				el.textContent?.trim()
			)
		).toEqual([
			m.transactions_total_many({ count: 142 }),
			m.transactions_total_many({ count: 142 })
		]);
	});

	it('names the whole month without a filter, and results with one', async () => {
		expect.assertions(2);
		await page.viewport(1280, 800);

		const countText = (c: HTMLElement) =>
			c.querySelector('[data-testid="summary-count"]')?.textContent?.trim();

		const unfiltered = await render(Page, { data: baseData(), form: null });
		// "142 transactions" — the whole month, not a result.
		expect(countText(unfiltered.container)).toBe(m.transactions_total_many({ count: 142 }));
		unfiltered.unmount();

		const withFilter = await render(Page, { data: filtered(), form: null });
		// "6 résultats". One word per concept: the bar said "6 transactions filtrées" here and
		// "Étiqueter les 6 résultats" on the trigger, naming one thing two ways.
		expect(countText(withFilter.container)).toBe(m.transactions_results_many({ count: 6 }));
	});

	it('withholds both conditional controls until a filter is active', async () => {
		expect.assertions(4);
		await page.viewport(1280, 800);

		const unfiltered = await render(Page, { data: baseData(), form: null });
		expect(bulkTriggers(unfiltered.container)).toHaveLength(0);
		expect(unfiltered.container.querySelectorAll('[data-testid="reset-filters"]')).toHaveLength(0);
		unfiltered.unmount();

		const withFilter = await render(Page, { data: filtered(), form: null });
		expect(bulkTriggers(withFilter.container)).toHaveLength(2);
		expect(withFilter.container.querySelectorAll('[data-testid="reset-filters"]')).toHaveLength(2);
	});

	it('keeps every button out of the live region', async () => {
		expect.assertions(1);
		await page.viewport(1280, 800);
		const { container } = await render(Page, { data: filtered(), form: null });

		// role="status" covers the TEXT only. With the controls inside it, every filter change
		// re-announces "Réinitialiser les filtres, bouton" alongside the figures.
		const withButtons = summaryRegions(container).filter(
			(region) => region.querySelector('button, a') !== null
		);
		expect(withButtons).toEqual([]);
	});

	it('zero results: the trigger stays focusable, drops the number, and explains itself', async () => {
		expect.assertions(4);
		await page.viewport(1280, 800);
		const { container } = await render(Page, {
			data: filtered({
				pagination: {
					page: 1,
					pageSize: 25,
					totalTransactions: 0,
					totalPages: 1,
					hasPrevious: false,
					hasNext: false
				}
			}),
			form: null
		});

		const trigger = bulkTriggers(container)[0];
		// aria-disabled rather than disabled, so Tab reaches it and the explanation is heard. BOTH
		// halves asserted: the identical defect was fixed once on this trigger and survived two more
		// PRs on the tags editor's Save button, because the report named one line instead of a shape.
		expect(trigger.getAttribute('aria-disabled')).toBe('true');
		expect(trigger.disabled).toBe(false);
		// The locked label without its number: there is no number to say.
		expect(trigger.textContent?.trim()).toBe(m.tags_bulk_cta_disabled());
		const describedBy = trigger.getAttribute('aria-describedby');
		expect(describedBy && container.querySelector(`#${describedBy}`)).toBeTruthy();
	});

	it('no tag exists yet: the trigger is still rendered, disabled, naming the only way to create one', async () => {
		expect.assertions(3);
		await page.viewport(1280, 800);
		const { container } = await render(Page, { data: filtered({ allTags: [] }), form: null });

		// Deliberately unlike the tag FILTER, which is not rendered at all in this case. A filter
		// with no possible value has nothing to offer; an unavailable ACTION has to teach the
		// condition under which it becomes available.
		const trigger = bulkTriggers(container)[0];
		expect(trigger).toBeTruthy();
		expect(trigger.getAttribute('aria-disabled')).toBe('true');
		expect(container.textContent).toContain(m.tags_bulk_cta_no_tags_hint());
	});

	it('over the cap: the refusal is a warning up front, naming a fallback with its real count', async () => {
		expect.assertions(4);
		await page.viewport(1280, 800);
		const { container } = await render(Page, {
			data: filtered({
				pagination: {
					page: 1,
					pageSize: 25,
					totalTransactions: 312,
					totalPages: 13,
					hasPrevious: false,
					hasNext: true
				},
				bulkFallback: { kind: 'expense', count: 186 }
			}),
			form: null
		});

		// Amber, not rose, and OUTSIDE the dialog: the cap is not something the user broke, and a
		// refusal only reachable by opening a dialog is a refusal the user meets too late.
		const banners = [...container.querySelectorAll('[role="alert"]')].filter((el) =>
			el.textContent?.includes(m.tags_bulk_over_limit_body())
		);
		expect(banners).toHaveLength(2);
		expect(banners[0].className).toContain('amber');
		// The REAL count, so the user sees which narrowing passes before clicking anything.
		expect(banners[0].textContent).toContain(
			m.tags_bulk_over_limit_fallback_expense({ count: 186 })
		);
		expect(banners[0].querySelector(`a`)?.textContent?.trim()).toBe(
			m.tags_bulk_over_limit_action()
		);
	});

	it('over the cap with nothing that would fit: the banner offers no route at all', async () => {
		expect.assertions(3);
		await page.viewport(1280, 800);
		const { container } = await render(Page, {
			data: filtered({
				pagination: {
					page: 1,
					pageSize: 25,
					totalTransactions: 312,
					totalPages: 13,
					hasPrevious: false,
					hasNext: true
				},
				bulkFallback: null
			}),
			form: null
		});

		const banners = [...container.querySelectorAll('[role="alert"]')].filter((el) =>
			el.textContent?.includes(m.tags_bulk_over_limit_body())
		);
		expect(banners).toHaveLength(2);
		// Present, and silent about routes. Proposing one that cannot help is the /upcoming-bills
		// defect closed in #99 — worse here, because it would name a number the user can check.
		expect(banners[0].textContent).not.toContain(m.tags_bulk_over_limit_action());
		expect(banners[0].querySelector('a')).toBeNull();
	});

	it('under the cap: no refusal at all', async () => {
		expect.assertions(1);
		await page.viewport(1280, 800);
		const { container } = await render(Page, {
			data: filtered({
				pagination: {
					page: 1,
					pageSize: 25,
					totalTransactions: MAX_BULK_TAG_TRANSACTIONS,
					totalPages: 10,
					hasPrevious: false,
					hasNext: false
				}
			}),
			form: null
		});

		// Exactly AT the cap, not comfortably under it: the boundary is where an off-by-one lives.
		expect(container.textContent).not.toContain(m.tags_bulk_over_limit_body());
	});

	/** One row, so the table exists to measure the band against. */
	const ONE_ROW = [
		{
			id: 'tx-1',
			date: '2026-06-22',
			label: 'Restaurante Adega',
			payee: 'Restaurante Adega',
			amountCents: -5210,
			type: 'expense' as const,
			category: 'Voyages',
			importedCategory: 'Voyages',
			manualCategory: null,
			isManualCategory: false,
			nature: 'spending' as const,
			manualNature: null,
			natureSource: 'category' as const,
			source: 'manual' as const,
			suggestion: null,
			receiptCount: 0,
			accountId: 'account-1',
			note: null,
			tags: []
		}
	];

	it('desktop: the band sits above the table card, under the totals', async () => {
		expect.assertions(6);
		await page.viewport(1280, 800);
		const { container } = await render(Page, {
			data: baseData({ transactions: ONE_ROW }),
			form: null
		});

		const band = container.querySelector<HTMLElement>('[data-testid="summary-band"]')!;
		const table = container.querySelector<HTMLElement>('table')!;
		expect(band).toBeTruthy();
		// A bare line above the table card since 2026-12-05 (owner: a summary card of its own made
		// too big a forehead), and never inside the card, which the detail panel narrows.
		expect(band.contains(table)).toBe(false);
		expect(table.closest('section')!.contains(band)).toBe(false);
		expect(Math.round(band.getBoundingClientRect().bottom)).toBeLessThanOrEqual(
			Math.round(table.getBoundingClientRect().top)
		);
		// The totals lead the page, above the filters and the band (#1877).
		const totals = summaryRegions(container)[0];
		expect(band.contains(totals)).toBe(false);
		expect(totals.getBoundingClientRect().bottom).toBeLessThanOrEqual(
			band.getBoundingClientRect().top
		);
	});

	it('labels each figure of the card: the difference, then income and expenses', async () => {
		await page.viewport(1280, 800);
		const { container } = await render(Page, { data: baseData(), form: null });
		const totals = summaryRegions(container)[0];
		const texts = (selector: string) =>
			[...totals.querySelectorAll(selector)].map((e) => e.textContent?.trim());

		expect(texts('dt')).toEqual([
			m.transactions_totals_difference(),
			m.transactions_totals_income_label(),
			m.transactions_totals_expense_label()
		]);
		expect(texts('dd')).toEqual([426000 - 341890, 426000, 341890].map((c) => formatCents(c)));
	});
});
