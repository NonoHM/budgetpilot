import { page } from 'vitest/browser';
import { restingColumns } from '$lib/domain/tableColumns';
import { TRANSACTION_COLUMNS } from '$lib/domain/transactionColumns';
import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import Page from './+page.svelte';
import type { PageData } from './$types';
import { TRANSACTION_NATURES } from '$lib/domain/transaction';
import { MAX_MANUAL_AMOUNT_MAJOR } from '$lib/domain/money';

/**
 * The three protected columns, in one guard.
 *
 * `w-[Npx]` on a `<td>` is only a SUGGESTION: this table is `table-layout: auto`, so a column is
 * sized from its content's intrinsic max-width and any content that cannot shrink wins. The fix,
 * recorded in CLAUDE.md for the Étiquettes column, is a fixed-width inner block carrying the cell's
 * padding — which gives the column a max-content of exactly N.
 *
 * That fix was applied to Étiquettes alone, and the same defect stayed in Catégorie and Montant.
 * Measured in a real browser before this file existed: a long unbreakable category name expanded its
 * column from 160px to 335px and took 175px off Libellé (668 -> 493), and a long multi-word one
 * wrapped and grew the row from 63px to 103px — the exact invariant the Étiquettes column was
 * engineered to protect ("la hauteur de ligne ne bouge pas d'une ligne à l'autre, c'est ce qui garde
 * le tableau scannable").
 *
 * ONE test for all three, deliberately, rather than a third copy of the Étiquettes case: this is one
 * pattern with three sites, and a per-column test is what let two of them survive. Each column was
 * broken separately and watched red — a shared guard that only catches one column would be worse
 * than three separate ones, because it would read as covering all three.
 */

/** Long, and unbreakable: one token with no space is what a column cannot shrink around. */
const UNBREAKABLE = 'Remboursementsprofessionnelsexceptionnels';
/** Long, but breakable: this one does not widen a column, it grows the ROW by wrapping. */
const WORDY = 'Abonnements et services numériques récurrents';

function makeTransaction(overrides: Record<string, unknown> = {}) {
	return {
		id: 'tx-1',
		date: '2026-06-22',
		label: 'Restaurante Adega',
		payee: 'Restaurante Adega',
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
		tags: [],
		...overrides
	};
}

/**
 * Every shape that has ever widened a column or moved a row, on one page:
 * an ordinary row to compare against, both long-category shapes, a long unbreakable LABEL (the 1fr
 * column, which is the one allowed to absorb slack), a long tag name at the chip cap, and an amount
 * far past any real one.
 */
const ROWS = [
	makeTransaction({ id: 'tx-plain' }),
	makeTransaction({ id: 'tx-cat-unbreakable', category: UNBREAKABLE }),
	makeTransaction({ id: 'tx-cat-wordy', category: WORDY }),
	makeTransaction({ id: 'tx-label', label: `${UNBREAKABLE}${UNBREAKABLE}` }),
	makeTransaction({
		id: 'tx-tags',
		tags: [
			{ id: 'tag-1', name: 'Vacances Portugal 2026', colorToken: 'clay' },
			{ id: 'tag-2', name: 'Remboursable Marc', colorToken: 'ochre' }
		]
	}),
	makeTransaction({ id: 'tx-amount', amountCents: -99999999999 }),
	// Two répartie shapes (design 1l–1o). The badge is `shrink-0` beside a `min-w-0 truncate` name,
	// so the case that matters is a LONG UNBREAKABLE dominant category carrying a count: the column
	// holds 160/140 only if the name yields and the number does not. A short category with a badge
	// would pass whatever either of them did.
	makeTransaction({
		id: 'tx-split-many',
		splitIndicator: {
			dominantCategory: UNBREAKABLE,
			dominantNature: 'spending' as const,
			otherCategoryCount: 5,
			partCount: 6,
			parts: [
				{ category: UNBREAKABLE, amountCents: -2000 },
				{ category: 'Maison', amountCents: -1000 },
				{ category: 'Transport', amountCents: -800 },
				{ category: 'Énergie', amountCents: -600 },
				{ category: 'Loisirs', amountCents: -500 },
				{ category: 'Santé', amountCents: -310 }
			]
		}
	}),
	// The « ×2 » form, which renders at a different width — two characters against three — and is
	// the one shape that exists at all only because a bare category name would be indistinguishable
	// from an unsplit row.
	makeTransaction({
		id: 'tx-split-same',
		splitIndicator: {
			dominantCategory: 'Restaurants',
			dominantNature: 'spending' as const,
			otherCategoryCount: 0,
			partCount: 2,
			parts: [
				{ category: 'Restaurants', amountCents: -2605 },
				{ category: 'Restaurants', amountCents: -2605 }
			]
		}
	})
];

function baseData(overrides: Record<string, unknown> = {}): PageData {
	return {
		user: { email: 'test@example.com', role: 'USER' as const },
		baseDenomination: { currency: 'EUR', exponent: 2 },
		transactions: ROWS,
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
			totalTransactions: ROWS.length,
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

function selected(overrides: Record<string, unknown> = {}) {
	return baseData({
		selectedTransaction: {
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
		},
		...overrides
	});
}

/** The rendered width of each column after Date, from Libellé on, read off the header row. */
function columnWidths(container: HTMLElement): number[] {
	return [
		...container.querySelectorAll('table thead th:not([data-testid="date-header-cell"])')
	].map((th) => Math.round(th.getBoundingClientRect().width));
}

function rowHeights(container: HTMLElement): number[] {
	return [...container.querySelectorAll('table tbody tr')].map((tr) =>
		Math.round(tr.getBoundingClientRect().height)
	);
}

/**
 * The longest label the app's OWN default catalogue can produce (`server/categories/defaults.ts`),
 * and the longest one measured on a real instance. Both must render whole on a plain row, which is
 * the property the 184/200 column set exists for — see `colCategory` in `+page.svelte` for the
 * measured widths.
 *
 * Read from the catalogue rather than retyped would be better still, but the catalogue is a server
 * module and this is a browser spec; the pairing is pinned by `defaults.spec.ts` instead, which
 * fails if `Factures & énergie` is renamed.
 */
const LONGEST_DEFAULT = 'Factures & énergie';
const LONGEST_MEASURED = 'Produits ménagers';

/** Every category name rendered on a PLAIN row, with whether the ellipse fired on it. */
function truncatedCategories(container: HTMLElement): string[] {
	return [...container.querySelectorAll('table tbody tr')]
		.map((tr) => tr.querySelector('[data-testid="category-cell"] span.truncate'))
		.filter((span): span is HTMLElement => span instanceof HTMLElement)
		.filter((span) => span.scrollWidth > span.clientWidth)
		.map((span) => (span.textContent ?? '').trim());
}

describe('the table holds its column set whatever the content', () => {
	it('pins Catégorie, Étiquettes and Montant in both column sets, and keeps every row one height', async () => {
		expect.assertions(5);
		// 2xl: between xl and 2xl the open table drops Étiquettes beside the panel (#1514), so the
		// open set is measured where it still has all three columns.
		await page.viewport(1536, 800);

		// MEASURED, not read off class lists. A class assertion passes happily against a column that
		// is nothing like the figure it names — which is precisely how this defect survived: the
		// header measured 190px while the rendered column was 262px.
		const roomy = await render(Page, { data: baseData(), form: null });
		const roomyCols = columnWidths(roomy.container);
		// Libellé is `1fr` and is the ONLY column allowed to move: it absorbs the slack.
		//
		// 200/184, not the design plate's 160/140: the plate's §1m sized the COLUMN where it meant
		// the CONTENT, and at `px-4` the content is 32px narrower, so every label past
		// « Investissement » ellipsed on an ordinary row. The figures moved with the plate; see
		// `colCategory`. The `truncates nothing` test below is what makes this pair meaningful —
		// on its own a width is a number nobody can read a defect out of.
		//
		// 170 for Montant: this page carries an amount of eight digits, see the #1744 case below.
		expect(roomyCols.slice(1)).toEqual([200, 240, 170]);
		// One height for every row, including the two long-category rows and the two répartie ones.
		// A wrapped category grows its row, and a table whose row height follows its content stops
		// being scannable. The badge is free only as long as it stays under the height the Libellé
		// cell's two lines already fix — which is a claim about MARGINS, not about the badge's own
		// 24px, and it is the claim the tags chantier got wrong.
		expect(new Set(rowHeights(roomy.container)).size).toBe(1);
		roomy.unmount();

		const tight = await render(Page, { data: selected(), form: null });
		const tightCols = columnWidths(tight.container);
		expect(tightCols.slice(1)).toEqual([184, 190, 170]);
		expect(new Set(rowHeights(tight.container)).size).toBe(1);
		// And the narrowing is the ONLY thing that moved the 1fr column: it gave up width to the
		// panel rather than to a neighbour that refused to shrink.
		expect(tightCols[0]).toBeLessThan(roomyCols[0]);
	});

	/**
	 * The property the widths exist FOR, asserted separately from the widths themselves.
	 *
	 * A width is a number; it cannot say whether a name fits, because whether it fits depends on the
	 * cell's padding, the colour dot, the gap and the font — four things that can each move without
	 * the width moving. Pinning only the figure is how « Produits ménagers » came to ellipse beside
	 * a 240px Étiquettes column that was entirely empty.
	 *
	 * ABSOLUTE, not comparative: `../../lib/components/.../layout.css` is imported at the top of this
	 * file, and a geometry spec whose stylesheet never loaded measures UA defaults while reporting
	 * plausible numbers. The unbreakable name below is what proves the environment exists at all —
	 * it MUST truncate, and a run with no stylesheet has no `truncate` rule to fire.
	 */
	it('truncates nothing an ordinary row can carry, at either column set', async () => {
		expect.assertions(4);
		await page.viewport(1280, 800);

		const rows = [
			makeTransaction({ id: 'tx-default-longest', category: LONGEST_DEFAULT }),
			makeTransaction({ id: 'tx-measured-longest', category: LONGEST_MEASURED }),
			makeTransaction({ id: 'tx-cat-unbreakable', category: UNBREAKABLE })
		];

		const roomy = await render(Page, { data: baseData({ transactions: rows }), form: null });
		// Only the 40-character unbreakable one gives way, and it is the calibration: something has
		// to fire, or the `truncate` class is not in effect and this test proves nothing.
		expect(truncatedCategories(roomy.container)).toEqual([UNBREAKABLE]);
		expect(truncatedCategories(roomy.container)).not.toContain(LONGEST_DEFAULT);
		roomy.unmount();

		const tight = await render(Page, { data: selected({ transactions: rows }), form: null });
		expect(truncatedCategories(tight.container)).toEqual([UNBREAKABLE]);
		expect(truncatedCategories(tight.container)).not.toContain(LONGEST_MEASURED);
	});

	// #1744: an amount above a million was cut by the ellipse, so its last digits and its currency
	// were missing. The column takes what its page needs, and Libellé gives the difference.
	const huf = { currency: 'HUF' };
	it.each([
		['ordinary amounts', [{ amountCents: -5210 }], 130, 110],
		['amounts above a million', [{ amountCents: 145025000, ...huf }, {}], 170, 170],
		[
			'the largest amount the app accepts',
			[{ amountCents: -MAX_MANUAL_AMOUNT_MAJOR * 1000 + 1, currency: 'KWD', exponent: 3 }, {}],
			210,
			210
		],
		[
			'a part of a very large amount',
			[
				{
					amountCents: -725125000000,
					...huf,
					matchedCategoryAllocation: { category: 'Restaurants', amountCents: -100 }
				}
			],
			210,
			210
		]
	])('shows %s whole, beside the panel too', async (_, amounts, roomyWidth, openWidth) => {
		await page.viewport(1280, 800);
		const transactions = amounts.map((amount, i) => makeTransaction({ id: `tx-${i}`, ...amount }));
		for (const [data, width] of [
			[baseData({ transactions }), roomyWidth],
			[selected({ transactions }), openWidth]
		] as const) {
			const view = await render(Page, { data, form: null });
			await document.fonts.ready;
			expect(columnWidths(view.container).at(-1)).toBe(width);
			const cells = [
				...view.container.querySelectorAll<HTMLElement>('tbody td:last-child .truncate')
			];
			expect(cells.length).toBeGreaterThan(0);
			for (const cell of cells)
				expect(cell.scrollWidth, cell.textContent ?? '').toBeLessThanOrEqual(cell.clientWidth);
			const table = view.container.querySelector('table')!;
			expect(table.scrollWidth).toBeLessThanOrEqual(table.parentElement!.clientWidth);
			view.unmount();
		}
	});

	it('takes the room of a long amount from Étiquettes when no row has a tag', async () => {
		await page.viewport(1280, 800);
		const widths: number[] = [];
		for (const row of [{ amountCents: -5210 }, { amountCents: 145025000, ...huf }]) {
			const view = await render(Page, {
				data: baseData({ transactions: [makeTransaction({ tags: [], ...row })] }),
				form: null
			});
			widths.push(columnWidths(view.container).at(-2)!);
			view.unmount();
		}
		expect(widths).toEqual([240, 120]);
	});
});
