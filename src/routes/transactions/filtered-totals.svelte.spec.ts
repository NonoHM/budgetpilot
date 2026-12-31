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
 * The filtered-set totals, and the three states the design requires to be told apart
 * ("TROIS ÉTATS QUI NE SE RESSEMBLENT PAS", section 4C):
 *
 *   normal  — the figures
 *   zero    — the filter answered and there is nothing: writes "0,00 €"
 *   error   — the query never ran: writes "—", because "un tiret n'est pas un montant : il dit
 *             « on ne sait pas », ce qui est exactement la vérité"
 *
 * As shipped there was one rendering for all three, gated on `incomeCents > 0 || expenseCents > 0`,
 * so a true zero and a failed query both rendered NOTHING and were indistinguishable — while the
 * page still asserted "0 transaction" and "Aucune transaction pour ces critères", two statements
 * the server cannot make when it never evaluated the filter.
 *
 * Rendered in a real browser rather than asserted over source text: what is under test is which of
 * three renderings a reader actually gets, and `role`/`aria-live` are only meaningful as computed
 * attributes on a live node.
 */

function baseData(overrides: Record<string, unknown> = {}): PageData {
	return {
		user: { email: 'test@example.com', role: 'USER' as const },
		transactions: [],
		selectedTransaction: null,
		selectedSuggestion: null,
		categoryOptions: ['Loyer'],
		categories: [{ name: 'Loyer' }],
		accounts: [],
		allTags: [],
		categoryColors: {},
		hasNoTransactions: false,
		columns: restingColumns(TRANSACTION_COLUMNS),
		natureOptions: TRANSACTION_NATURES,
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
		filteredTotals: { incomeCents: 12000, expenseCents: 71270 },
		converted: { count: 0, currencies: [] },
		leftOut: { count: 0, currencies: [] },
		queryError: false,
		dateRangeError: false,
		pagination: {
			page: 1,
			pageSize: 25,
			totalTransactions: 6,
			totalPages: 1,
			hasPrevious: false,
			hasNext: false
		},
		uncategorizedCount: 0,
		classifyStackIds: [],
		transferProposals: { pairs: [], total: 0, ambiguousCount: 0 },
		transferPartner: null,
		...overrides
	} as unknown as PageData;
}

/** The totals region: one card for every width since #1877, so exactly one node. */
function totalsRegions(container: HTMLElement): HTMLElement[] {
	return [...container.querySelectorAll('[data-testid="filtered-totals"]')] as HTMLElement[];
}

describe('filtered-set totals: three states that do not resemble each other', () => {
	it('normal: writes both figures', async () => {
		await page.viewport(1280, 800);
		const { container } = await render(Page, { data: baseData(), form: null });

		const regions = totalsRegions(container);
		expect(regions).toHaveLength(1);
		for (const region of regions) {
			expect(region.textContent).toContain('120,00');
			expect(region.textContent).toContain('712,70');
			// What came in minus what went out leads, below zero here.
			expect(region.querySelector('dd')!.textContent).toMatch(/^-592,70\s€$/);
			expect(region.textContent).not.toContain('—');
		}
	});

	// #1670: another filter moves the digits that changed, on both surfaces.
	it('moves the changed digits when the filter changes the totals', async () => {
		const { container, rerender } = await render(Page, { data: baseData(), form: null });
		await rerender({
			data: baseData({ filteredTotals: { incomeCents: 12000, expenseCents: 71470 } })
		});
		for (const region of totalsRegions(container)) {
			expect([...region.querySelectorAll('[data-rolling]')].map((e) => e.textContent)).toEqual([
				'4',
				'4'
			]);
		}
	});

	it('true zero: writes 0,00 € rather than nothing at all', async () => {
		// The whole point of the state: the filter ran and the answer is zero, which is a FIGURE.
		// BREAK-THE-CHECK: restoring the `incomeCents > 0 || expenseCents > 0` gate empties the
		// region and this fails on the first `toContain` — verified by hand, see the PR report.
		await page.viewport(1280, 800);
		const { container } = await render(Page, {
			data: baseData({
				filteredTotals: { incomeCents: 0, expenseCents: 0 },
				pagination: { ...baseData().pagination, totalTransactions: 0 }
			}),
			form: null
		});

		for (const region of totalsRegions(container)) {
			expect(region.textContent).toContain('0,00');
			expect(region.textContent).toContain(m.transactions_totals_zero_label());
			expect(region.textContent).not.toContain('—');
		}
	});

	it.each([['queryError'], ['dateRangeError']])(
		'%s: writes — and says the totals are unavailable, never a figure',
		async (flag) => {
			await page.viewport(1280, 800);
			const { container } = await render(Page, {
				data: baseData({
					[flag]: true,
					filteredTotals: { incomeCents: 0, expenseCents: 0 },
					pagination: { ...baseData().pagination, totalTransactions: 0 }
				}),
				form: null
			});

			for (const region of totalsRegions(container)) {
				expect(region.textContent).toContain('—');
				expect(region.textContent).toContain(m.transactions_totals_unavailable_label());
				// A zero here would be the original defect: an unrun query reported as an empty result.
				expect(region.textContent).not.toContain('0,00');
			}
		}
	);

	it('the error state never claims a transaction count, because none was computed', async () => {
		// The false claim this fixes: with the query rejected, the header still read "0 transaction,
		// page 1" and the list still read "Aucune transaction pour ces critères" — both asserting an
		// evaluated, empty result set. The server zeroes those fields precisely BECAUSE it has no
		// answer (+page.server.ts, the `queryError || dateRangeError` branch).
		await page.viewport(1280, 800);
		const { container } = await render(Page, {
			data: baseData({
				queryError: true,
				filteredTotals: { incomeCents: 0, expenseCents: 0 },
				pagination: { ...baseData().pagination, totalTransactions: 0 }
			}),
			form: null
		});

		expect(container.textContent).not.toContain(m.transactions_count_one({ count: 0, page: 1 }));
		expect(container.textContent).not.toContain(m.transactions_no_transactions_criteria());
		expect(container.textContent).not.toContain(m.transactions_empty_no_results_body());
		// ...and it says what did happen instead.
		expect(container.textContent).toContain(m.transactions_empty_query_error_title());
	});

	it('renders the same regex glyph at both sizes, and never a bare letter', async () => {
		// A character on a background is a typo; a character in a bordered box is a button. Desktop
		// rendered a lowercase "r" while mobile already rendered ".*" — the glyph that exists is
		// unified upward rather than a third one invented.
		expect.assertions(2);
		await page.viewport(1280, 800);
		const { container } = await render(Page, { data: baseData(), form: null });

		const toggles = [...container.querySelectorAll('button')].filter(
			(b) => b.getAttribute('aria-label') === m.transactions_regex_toggle_aria()
		);
		// Both surfaces render at once, a known duplication: asserting a count of 2 is what stops
		// this passing while one of the two has been left behind.
		expect(toggles).toHaveLength(2);
		expect(toggles.map((b) => (b.textContent ?? '').trim())).toEqual(['.*', '.*']);
	});

	it('keeps ONE live region whose role never changes across the three states', async () => {
		// The design is explicit that the role must not be swapped mid-flight: "un élément qui
		// bascule status → alert n'est pas détecté de façon fiable par tous les lecteurs d'écran".
		// So the error is announced by its CONTENT ("Totaux indisponibles" first), not by escalating
		// politeness.
		await page.viewport(1280, 800);

		const seen = new Set<string>();
		for (const data of [
			baseData(),
			baseData({ filteredTotals: { incomeCents: 0, expenseCents: 0 } }),
			baseData({ queryError: true, filteredTotals: { incomeCents: 0, expenseCents: 0 } })
		]) {
			const view = await render(Page, { data, form: null });
			for (const region of totalsRegions(view.container)) {
				seen.add(`${region.getAttribute('role')}|${region.getAttribute('aria-live')}`);
			}
			view.unmount();
		}

		expect([...seen]).toEqual(['status|polite']);
	});

	it('names what did NOT change, while the totals stay unknown', async () => {
		// The design (7A) wanted the invalid-regex state to keep showing the previous valid
		// expression's figures. The shipped behaviour is the opposite and is deliberately kept: the
		// server never evaluated this filter, so printing figures beside the current input would
		// claim they describe it. The useful half of the design is the SENTENCE — saying which
		// results are on screen — and that is what is added.
		//
		// Both halves are asserted in ONE test on purpose. Split across two, a later change could
		// keep the sentence and quietly restore the figures, leaving a page that says "these are the
		// last valid expression's results" directly above totals that match neither.
		expect.assertions(3);
		await page.viewport(1280, 800);
		const { container } = await render(Page, {
			data: baseData({ queryError: true, filteredTotals: { incomeCents: 0, expenseCents: 0 } }),
			form: null
		});

		// A COUNT of 2, not a substring search of the whole page. Both filter surfaces render
		// simultaneously at every viewport, so `container.textContent).toContain(...)` is satisfied
		// by either one of them: deleting the sentence from the desktop bar alone left this test
		// green when it was written that way.
		expect(
			[...container.querySelectorAll('p')].filter(
				(p) => p.textContent?.trim() === m.transactions_regex_error_unchanged()
			)
		).toHaveLength(2);
		expect(container.textContent).toContain(m.transactions_totals_unavailable_label());
		// The placeholder, not a figure: a dash says "we do not know", which is the truth here.
		expect(totalsRegions(container)[0]?.textContent).toContain('—');
	});

	it('gives the error state the warning tone, never danger: nothing is broken for the user', async () => {
		await page.viewport(1280, 800);
		const { container } = await render(Page, {
			data: baseData({ queryError: true, filteredTotals: { incomeCents: 0, expenseCents: 0 } }),
			form: null
		});

		for (const region of totalsRegions(container)) {
			// Tailwind v4's own amber-700, not a recomputation.
			expect(getComputedStyle(region).color).toBe('oklch(0.555 0.163 48.998)');
		}
	});

	it('says once, right under the card, which amounts were converted or left out', async () => {
		const { container } = await render(Page, {
			data: baseData({
				converted: { count: 2, currencies: ['USD'] },
				leftOut: { count: 1, currencies: ['GBP'] }
			}),
			form: null
		});
		const [region] = totalsRegions(container);
		for (const id of ['converted-notice', 'left-out-notice']) {
			const notices = [...container.querySelectorAll(`[data-testid="${id}"]`)];
			expect(notices).toHaveLength(1);
			expect(region.nextElementSibling!.contains(notices[0])).toBe(true);
		}
	});
});
