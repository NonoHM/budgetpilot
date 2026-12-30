import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import Page from './+page.svelte';
import type { PageData } from './$types';
import { TRANSACTION_NATURES } from '$lib/domain/transaction';
import { expectHeaderActionsAt390 } from '$lib/headerActions.testing';

// Wave 0 (#1295), audit « Transactions ». Tests run in `fr` (pinned cookie), so literals are French.
const ROW = {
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
	currency: 'EUR',
	exponent: 2,
	type: 'expense',
	source: 'csv',
	tags: [],
	splitIndicator: null,
	linkedAccount: null,
	matchedCategoryAllocation: null,
	suggestion: null,
	receiptCount: 0
};

const data = {
	user: { email: 'test@example.com', role: 'USER' },
	transactions: [
		{ ...ROW, id: 'a', date: '2026-06-12', label: 'PAUL', payee: 'PAUL' },
		{ ...ROW, id: 'b', date: '2026-06-12', label: 'UBER', payee: 'UBER' },
		{ ...ROW, id: 'c', date: '2026-06-10', label: 'LIDL', payee: 'LIDL' }
	],
	selectedTransaction: null,
	accounts: [],
	allTags: [],
	selectedSuggestion: null,
	categoryOptions: ['Transport'],
	splitCategoryOptions: [],
	categories: [{ id: 'cat-transport', name: 'Transport' }],
	categoryColors: {},
	hasNoTransactions: false,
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
	selectedReceipts: [],
	waitingReceipts: { total: 0, receipts: [] },
	receiptMaxBytes: 10_000_000,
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
	it('puts the pager at the right, above the list and under it', async () => {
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
			// At the right edge of its row: the left holds the sort above, the rows per page under.
			expect(button.getBoundingClientRect().right).toBeGreaterThan(360);
		}
	});

	// Owner 2026-12-05: chevrons rather than the words, as every comparable pager does. The word
	// stays as the control's accessible name. Separates a worded pager (a visible word, no glyph)
	// from this one, at both widths, and a desktop pager without « 1 / 3 » from one with it.
	for (const [width, height] of [
		[390, 844],
		[1280, 800]
	] as const) {
		it(`turns pages with chevrons at ${width}, the word kept for screen readers`, async () => {
			await page.viewport(width, height);
			await render(Page, { data, form: null });
			for (const [word, glyph] of [
				['Précédent', 'chevron-left'],
				['Suivant', 'chevron-right']
			]) {
				const controls = [...document.querySelectorAll<HTMLElement>('a, button')].filter(
					(el) => el.checkVisibility() && el.textContent?.trim() === word
				);
				expect(controls).toHaveLength(2);
				for (const control of controls) {
					expect(control.querySelector(`svg[data-icon="${glyph}"]`)).not.toBeNull();
					const label = [...control.querySelectorAll('span')].find(
						(span) => span.textContent?.trim() === word
					)!;
					expect(label.getBoundingClientRect().width).toBeLessThanOrEqual(1);
				}
			}
			expect(visibleLeaves('1 / 3')).toHaveLength(2);
		});
	}

	// Owner 2026-12-05: the counter sat high beside the chevrons under the desktop table (a row
	// without items-center stretches it). Separates a stretched counter from a centred one, on every
	// visible pager at both widths.
	for (const width of [390, 1280]) {
		it(`centres « 1 / 3 » on its chevrons at ${width}`, async () => {
			await page.viewport(width, 844);
			await render(Page, { data, form: null });
			const counters = visibleLeaves('1 / 3');
			expect(counters).toHaveLength(2);
			for (const counter of counters) {
				const next = counter.nextElementSibling!.querySelector('svg')!.getBoundingClientRect();
				// The text's own box: a stretched span keeps its centre while its line sits at the top.
				const range = document.createRange();
				range.selectNodeContents(counter);
				const c = range.getBoundingClientRect();
				expect(Math.abs(c.top + c.height / 2 - (next.top + next.height / 2))).toBeLessThanOrEqual(
					1
				);
			}
		});
	}

	// Owner 2026-12-05: a funnel beside « Filtres », the word kept (a funnel alone is not universal).
	it('marks the « Filtres » trigger with a funnel beside its word', async () => {
		await page.viewport(390, 844);
		await render(Page, { data, form: null });
		const triggers = [...document.querySelectorAll('button')].filter(
			(el) => el.checkVisibility() && el.textContent?.trim() === 'Filtres'
		);
		expect(triggers).toHaveLength(1);
		const [trigger] = triggers;
		expect(trigger.querySelector('svg[data-icon="filter"]')).not.toBeNull();
	});

	// Owner 2026-12-05: the pager sits in the table's card with no rule of its own, so the head's
	// rule is the only line above the rows. Separates a ruled pager bar from this one.
	it('draws no rule under the desktop pager, the head carries the only one', async () => {
		await page.viewport(1280, 800);
		await render(Page, { data, form: null });
		const [next] = [...document.querySelectorAll<HTMLElement>('a, button')].filter(
			(el) => el.checkVisibility() && el.textContent?.trim() === 'Suivant'
		);
		const bar = next.closest<HTMLElement>('[data-testid="summary-band"]')!;
		expect(bar).not.toBeNull();
		expect(getComputedStyle(bar).borderBottomWidth).toBe('0px');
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
	// Owner 2026-12-05 (variants 2 + 4, impeccable and design-taste passes): at 390 the count is the
	// list's title and the two totals take a column each, label above a 20 px figure. Separates the
	// one-line 12-14 px band from the two-column layout; the desktop card keeps its one 12 px line.
	const visible = (selector: string) =>
		[...document.querySelectorAll<HTMLElement>(selector)].find((el) => el.checkVisibility())!;

	// Non-zero totals: the zero state is one sentence and has no figures to size.
	const withTotals = { ...data, filteredTotals: { incomeCents: 125000, expenseCents: 84250 } };

	it('titles the list with the count and stacks the two totals, evenly spaced, at 390', async () => {
		await page.viewport(390, 844);
		await render(Page, { data: withTotals, form: null });
		const count = visible('[data-testid="summary-count"]');
		expect(getComputedStyle(count).fontSize).toBe('16px');
		expect(getComputedStyle(count).fontWeight).toBe('600');
		const totals = visible('[data-testid="filtered-totals"]');
		const row = totals.getBoundingClientRect();
		expect(row.width).toBeGreaterThan(350);
		const cells = [...totals.children] as HTMLElement[];
		expect(cells).toHaveLength(2);
		const [expense, income] = cells;
		// Owner 2026-12-05: stacked, not side by side; each total a full row, label above its figure,
		// both flush left, and the same gap above income as above expenses.
		const title = count.getBoundingClientRect();
		const e = expense.getBoundingClientRect();
		const inc = income.getBoundingClientRect();
		expect(e.left).toBe(row.left);
		expect(inc.left).toBe(row.left);
		expect(inc.top).toBeGreaterThanOrEqual(e.bottom);
		expect(Math.round(inc.top - e.bottom)).toBe(Math.round(e.top - title.bottom));
		for (const cell of cells) {
			expect(getComputedStyle(cell.querySelector('span')!).fontSize).toBe('20px');
		}
	});

	it('keeps the desktop count at 14 px and the totals on one 12 px line at 1280', async () => {
		await page.viewport(1280, 800);
		await render(Page, { data: withTotals, form: null });
		const totals = visible('[data-testid="filtered-totals"]');
		expect(getComputedStyle(totals).fontSize).toBe('12px');
		const figure = totals.querySelector('span span') as HTMLElement;
		expect(getComputedStyle(figure).fontSize).toBe('12px');
		expect(getComputedStyle(visible('[data-testid="summary-count"]')).fontSize).toBe('14px');
	});

	// Owner 2026-12-05: the totals stacked at 1280 (a lg:flex that kept the mobile column), and a
	// summary card plus a pager bar made « too big a forehead » above the table. The summary is one
	// bare line right above the table card, the pager at its right end, spanning the full width: put
	// inside the card it narrowed with the detail panel and wrapped, moving the row the member had
	// just clicked (e2e tags.spec « the row staying put »). Separates the stacked totals, a band of
	// its own card, a band inside the column the panel narrows, and a pager on a row of its own.
	it('reads count, totals and pager on one full-width line above the table card at 1280', async () => {
		await page.viewport(1280, 800);
		await render(Page, { data: withTotals, form: null });
		const cells = [...visible('[data-testid="filtered-totals"]').children] as HTMLElement[];
		expect(cells).toHaveLength(2);
		expect(cells[0].getBoundingClientRect().top).toBe(cells[1].getBoundingClientRect().top);
		const band = visible('[data-testid="summary-band"]');
		const section = document.querySelector('table')!.closest('section')!;
		expect(section.contains(band)).toBe(false);
		expect(getComputedStyle(band).borderTopWidth).toBe('0px');
		const card = section.getBoundingClientRect();
		expect(Math.round(band.getBoundingClientRect().right)).toBe(Math.round(card.right));
		expect(Math.round(band.getBoundingClientRect().bottom)).toBeLessThanOrEqual(
			Math.round(card.top)
		);
		const counter = visibleLeaves('1 / 3')[0];
		expect(band.contains(counter)).toBe(true);
		// No banner showing, nothing between the card's edge and the head: an empty slot adds no gap.
		const head = document.querySelector('thead')!.getBoundingClientRect();
		expect(Math.round(head.top)).toBe(Math.round(card.top) + 1);
	});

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

// Owner 2026-12-05 (#1295): one rule for every header's actions at 390, read by the shared helper.
describe('header actions at 390 (#1295)', () => {
	it('draws every action as a 44 px button, full row or half, the primary first', async () => {
		await page.viewport(390, 844);
		await render(Page, { data, form: null });
		expectHeaderActionsAt390();
	});
});

// Critique before 1.6. Separates « first use, one way in » from « an empty result under filters ».
describe.each([
	[390, 844],
	[1280, 800]
])('/transactions with no transaction at all, at %i', (width, height) => {
	it('offers the first import and nothing that filters', async () => {
		await page.viewport(width, height);
		await render(Page, {
			data: {
				...data,
				transactions: [],
				hasNoTransactions: true,
				pagination: { ...data.pagination, totalTransactions: 0, totalPages: 1, hasNext: false }
			} as PageData,
			form: null
		});
		expect(visibleLeaves('Importez votre premier relevé')).toHaveLength(1);
		const imports = [...document.querySelectorAll('main a[href="/import"]')].filter((link) =>
			link.checkVisibility()
		);
		expect(imports.map((link) => link.textContent?.trim())).toEqual([
			'Importer mon premier relevé'
		]);
		expect(visibleLeaves('Aucune transaction pour ces critères.')).toHaveLength(0);
		expect(visibleLeaves('0 transaction')).toHaveLength(0);
		const inputs = [...document.querySelectorAll('main input, main [role="tab"]')];
		expect(inputs.length).toBeGreaterThan(0);
		expect(inputs.filter((input) => input.checkVisibility())).toEqual([]);
	});
});
