import { beforeEach, describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { SubmitFunction } from '$app/forms';
import '../layout.css';
import Page from './+page.svelte';
import { formatAmountRangeBounds, toBillRowDomKey } from '$lib/domain/upcomingBills';
import { formatCents } from '$lib/domain/budget';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import type {
	UpcomingBillRowView,
	UpcomingBillsMonthView
} from '$lib/server/upcoming-bills/service';
import { monthPage } from './monthPage';
import * as m from '$lib/paraglide/messages';
import type { PageData } from './$types';
import { expectHeaderActionsAt390 } from '$lib/headerActions.testing';

// A date of the current year is written without its year, so the year is pinned.
beforeAll(
	() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-31T12:00:00.000Z') })
);
afterAll(() => void vi.useRealTimers());

/**
 * `use:enhance` is replaced by a recorder rather than stubbed out, so the page's own submit
 * functions stay under test: the focus decisions live inside them, and they are exactly what a
 * DOM-only assertion cannot reach. The test then drives one by hand with a synthetic success and an
 * `update` that re-renders the post-mutation data — which is what makes the period `$effect` fire
 * for real, the detail the collapsed-group bug hid behind.
 */
const submitted = vi.hoisted(() => [] as { node: HTMLFormElement; submit: SubmitFunction }[]);

// The pages import the house `enhance` (#1336), so the recorder stands in for that module.
vi.mock('$lib/forms/enhance', () => ({
	enhance: (node: HTMLFormElement, submit: SubmitFunction) => {
		submitted.push({ node, submit });
		return {};
	}
}));

/** The recorded submit function of the (single) form posting to `action`. */
function submitFunctionFor(action: string): SubmitFunction {
	const entries = submitted.filter((entry) => entry.node.getAttribute('action') === action);
	expect(entries.length).toBe(1);
	return entries[0].submit;
}

/** Runs a recorded submit function through one successful round trip. */
async function runSubmit(action: string, applyUpdate: () => Promise<void>) {
	const callback = submitFunctionFor(action)({} as Parameters<SubmitFunction>[0]);
	if (typeof callback !== 'function') throw new Error('submit function returned no callback');
	await callback({
		result: { type: 'success', status: 200 },
		update: applyUpdate
	} as unknown as Parameters<Exclude<Awaited<ReturnType<SubmitFunction>>, void>>[0]);
}

const TODAY_ISO = '2026-07-31';

// Typed factory rather than an object literal per test: TypeScript narrows a literal's `null`
// fields to `null`, so a spec that later assigns a string to one passes vitest (esbuild strips
// types) and fails `npm run check`. See CLAUDE.md, "a green vitest says nothing about types".
function buildRow(overrides: Partial<UpcomingBillRowView> = {}): UpcomingBillRowView {
	return {
		rowKey: 'expense:netflix:2026-07-31:0',
		label: 'Netflix',
		initials: 'NF',
		category: 'Abonnements',
		nature: null,
		direction: 'expense',
		tier: 'confirmed',
		occurrenceCount: 6,
		cadence: 'monthly',
		anchorDayOfMonth: 31,
		dateIso: TODAY_ISO,
		status: 'upcoming',
		daysLate: null,
		estimatePassed: false,
		settledKind: null,
		amountCents: -1349,
		averageAmountCents: 1349,
		minAmountCents: 1349,
		maxAmountCents: 1349,
		variability: 'fixed',
		countsInRemainingTotal: true,
		appliedActionId: null,
		splitIndicator: null,
		splitIndicatorIsInherited: false,
		scheduledId: null,
		actionPayload: {
			direction: 'expense',
			normalizedLabel: 'netflix',
			label: 'NETFLIX.COM',
			dueDate: TODAY_ISO,
			anchorTransactionIds: '["transaction-1","transaction-2"]'
		},
		...overrides
	};
}

function buildData(
	overrides: Partial<UpcomingBillsMonthView> = {},
	address?: URLSearchParams
): PageData {
	return {
		converted: { count: 0, currencies: [] },
		leftOut: { count: 0, currencies: [] },
		bills: monthPage(
			{
				month: '2026-07',
				todayIso: TODAY_ISO,
				isCurrentMonth: true,
				isFutureMonth: false,
				// 12 months before TODAY_ISO, i.e. the month the detection window starts in.
				oldestNavigableMonth: '2025-07',
				streamCount: 1,
				emptyState: null,
				remainingExpenseCents: 1349,
				expectedIncomeCents: 0,
				rows: [buildRow()],
				observationCandidates: [],
				excludedStreams: [],
				...overrides
			},
			address
		)
	} as unknown as PageData;
}

/** The label and the amount that lead the screen. */
function headline(container: Element) {
	return ['dt', 'dd'].map((tag) =>
		container.querySelector(`[data-hero] ${tag}`)?.textContent?.trim()
	);
}

function outcomes(container: Element) {
	return [...container.querySelectorAll('[role="dialog"] dl > div')].map((row) => [
		row.querySelector('dt')?.textContent,
		row.querySelector('dd')?.textContent
	]);
}

describe('/upcoming-bills — split indicator (PR6)', () => {
	beforeEach(async () => {
		await page.viewport(1280, 900);
	});

	/**
	 * A settled row is EXACT (its own transaction's parts); a projected one is INHERITED (the
	 * flow's most recent occurrence) — see `toRowView`'s own docstring for why a projection cannot
	 * be exact. The two sentences must read differently, and an unsplit row must carry neither.
	 */
	it('is EXACT on a settled row and INHERITED on a projected one, never on an unsplit row', async () => {
		expect.assertions(5);

		const splitIndicator = {
			dominantCategory: 'Loisirs',
			dominantNature: 'spending' as const,
			otherCategoryCount: 1,
			partCount: 2,
			parts: [
				{ category: 'Loisirs', amountCents: -799 },
				{ category: 'Abonnements', amountCents: -550 }
			]
		};
		const exactRow = buildRow({
			rowKey: 'expense:netflix:2026-07-31:0',
			status: 'settled',
			settledKind: 'auto',
			splitIndicator,
			splitIndicatorIsInherited: false
		});
		const inheritedRow = buildRow({
			rowKey: 'expense:netflix:2026-08-31:1',
			status: 'upcoming',
			splitIndicator,
			splitIndicatorIsInherited: true
		});
		const unsplitRow = buildRow({ rowKey: 'expense:edf:2026-07-15:2' });

		await render(Page, {
			data: buildData({ rows: [exactRow, inheritedRow, unsplitRow], streamCount: 3 })
		});

		const exactName = m.splits_row_badge_others_short({ count: 2 });
		const inheritedName = m.splits_row_badge_inherited_short({
			detail: splitIndicator.parts
				.map((part) => `${part.category} ${formatCents(Math.abs(part.amountCents))}`)
				.join(', ')
		});

		// The desktop and mobile copy of every row render at once (see CLAUDE.md) — a floor, not
		// `.first()`, so a badge reaching only one of the two copies would go unnoticed.
		expect(page.getByText(exactName).elements().length).toBeGreaterThanOrEqual(2);
		expect(page.getByText(inheritedName).elements().length).toBeGreaterThanOrEqual(2);
		expect(exactName).not.toBe(inheritedName);
		// Scoped to the unsplit row's OWN subtree (both breakpoints render inside the same
		// `role="listitem"`): neither sentence, exact or inherited, may appear there.
		const unsplitElement = document.getElementById(
			`bill-row-${toBillRowDomKey(unsplitRow.rowKey)}`
		);
		expect(unsplitElement?.textContent).not.toContain(exactName);
		expect(unsplitElement?.textContent).not.toContain(inheritedName);
	});
});

describe('/upcoming-bills page', () => {
	beforeEach(async () => {
		submitted.length = 0;
		// The viewport is shared across a file, and two tests below change it. Reset to desktop so
		// neither leaks into whatever runs next.
		await page.viewport(1280, 900);
	});

	// Locked decision, asserted at the RENDER layer as well as in the domain: a stream at the
	// uncertain tier can never carry "En retard", however long its estimated date has been past.
	// The domain guarantees `status: 'upcoming'` / `daysLate: null` for it; this proves the page
	// does not re-derive lateness from the date on its own.
	it('renders an uncertain-tier row whose estimated date is long past among the open rows, never "En retard"', async () => {
		const { container } = await render(Page, {
			data: buildData({
				rows: [
					buildRow({
						rowKey: 'expense:spotify family:2026-05-18:0',
						label: 'Spotify Family',
						tier: 'uncertain',
						occurrenceCount: 2,
						// Two months past, and the row is still open.
						dateIso: '2026-05-18',
						status: 'upcoming',
						daysLate: null,
						estimatePassed: true,
						countsInRemainingTotal: false
					})
				]
			})
		});

		// Under a heading that is true of it, not « Dans les 7 jours ».
		expect(container.querySelector('#bills-group-passed')?.textContent).toContain(
			'Date estimée dépassée'
		);
		expect(container.querySelector('#bills-group-soon')).toBeNull();
		expect(container.textContent).not.toContain('En retard');
		// And it is excluded from the period total, in words.
		expect(container.textContent).toContain('hors total');
	});

	// C1 + I1. Written RED before the fix: the page used to key the disabled navigator and the
	// "engine is still observing" copy off `rows.length`, which walls in any user whose streams all
	// fall outside the displayed month (a yearly bill: eleven months out of twelve). `streamCount`
	// is the predicate that distinguishes "nothing detected, ever" from "nothing due here".
	it('keeps both period arrows reachable when streams exist but this month holds none of them', async () => {
		const { container } = await render(Page, {
			data: buildData({ streamCount: 4, rows: [], remainingExpenseCents: 0 })
		});

		const arrows = container.querySelectorAll('a[aria-label]');
		expect(arrows.length).toBe(2);
		for (const arrow of arrows) {
			expect(arrow.hasAttribute('href')).toBe(true);
			expect(arrow.getAttribute('aria-disabled')).toBeNull();
			expect(arrow.className).not.toContain('pointer-events-none');
		}

		// And the copy does not claim the engine found nothing.
		expect(container.textContent).not.toContain('Aucun flux récurrent détecté');
		expect(container.textContent).not.toContain('Le moteur observe encore');
		expect(container.textContent).toContain('Rien de prévu en');
	});

	it('disables both arrows only when no stream has ever been detected', async () => {
		const { container } = await render(Page, {
			data: buildData({ streamCount: 0, rows: [], remainingExpenseCents: 0 })
		});

		const arrows = container.querySelectorAll('a[aria-label]');
		expect(arrows.length).toBe(2);
		for (const arrow of arrows) {
			expect(arrow.hasAttribute('href')).toBe(false);
			expect(arrow.getAttribute('aria-disabled')).toBe('true');
			expect(arrow.getAttribute('role')).toBe('link');
			expect(arrow.getAttribute('tabindex')).toBe('-1');
		}
		expect(container.textContent).toContain('Aucun flux récurrent détecté');
	});

	/**
	 * Task 2026-08-02, follow-up to #97: an all-stale user (every detected stream silent longer
	 * than one tolerated cycle) must see the "en veille" copy, never the "changez de mois" copy —
	 * that remedy cannot work for a stream that will never project again. `streamCount` stays
	 * non-zero (the trap), so the navigator must stay reachable at the same time.
	 */
	describe('the all-stale empty state, task 2026-08-02', () => {
		it('renders the stale copy, never the "changez de mois" copy, when emptyState is all-stale', async () => {
			expect.assertions(3);
			const { container } = await render(Page, {
				data: buildData({
					streamCount: 1,
					emptyState: 'all-stale',
					rows: [],
					remainingExpenseCents: 0
				})
			});

			await expect.element(page.getByText(m.bills_none_due_stale_title())).toBeInTheDocument();
			expect(container.textContent).toContain(m.bills_none_due_stale_description());
			expect(container.textContent).not.toContain(m.bills_none_due_description());
		});

		it('keeps the period navigator reachable in the all-stale state', async () => {
			expect.assertions(1 + 2 * 4);
			const { container } = await render(Page, {
				data: buildData({
					streamCount: 1,
					emptyState: 'all-stale',
					rows: [],
					remainingExpenseCents: 0
				})
			});

			const arrows = container.querySelectorAll('a[aria-label]');
			expect(arrows.length).toBe(2);
			for (const arrow of arrows) {
				expect(arrow.hasAttribute('href')).toBe(true);
				expect(arrow.getAttribute('aria-disabled')).toBeNull();
				expect(arrow.getAttribute('tabindex')).toBeNull();
				expect(arrow.className).not.toContain('pointer-events-none');
			}
		});

		it('still renders the ordinary "changez de mois" copy when a live stream exists elsewhere', async () => {
			expect.assertions(1);
			const { container } = await render(Page, {
				data: buildData({
					streamCount: 1,
					emptyState: null,
					rows: [],
					remainingExpenseCents: 0
				})
			});

			expect(container.textContent).toContain(m.bills_none_due_description());
		});

		/**
		 * Fix round 1, IMPORTANT #2: `emptyState` is computed over the whole 12-month lookback, not
		 * the displayed period, so it stays `'all-stale'` on every month — including ones where
		 * "changez de mois pour les retrouver" is actually TRUE (the stream's own realized rows
		 * really do sit in a different month). On a PAST month the stale copy would replace accurate,
		 * month-named advice with a generic non-explanation that drops the month name the user
		 * navigated by. The stale branch must therefore not fire there.
		 */
		it('keeps the ordinary past-month copy, never the stale copy, on a past month even when emptyState is all-stale', async () => {
			expect.assertions(2);
			const { container } = await render(Page, {
				data: buildData({
					month: '2025-11',
					isCurrentMonth: false,
					isFutureMonth: false,
					streamCount: 1,
					emptyState: 'all-stale',
					rows: [],
					remainingExpenseCents: 0
				})
			});

			expect(container.textContent).toContain(m.bills_none_due_title_past({ month: 'novembre' }));
			expect(container.textContent).not.toContain(m.bills_none_due_stale_title());
		});
	});

	// B2. Detection is pinned to the 12 months before today, so a month older than
	// `oldestNavigableMonth` holds nothing AND keeps a non-zero `streamCount` — which lands on the
	// "Rien de prévu en juin 2024 · Changez de mois pour les retrouver" state: a false claim about a
	// month the user really did pay bills in, whose suggested remedy is the one action that cannot
	// help. The navigator stops at the boundary instead, with the arrow treatment the page already
	// owns; the "next" arrow is untouched, since walking forward is always meaningful.
	it('makes the previous arrow inert at the edge of the detection window, alive one month later', async () => {
		const atBoundary = await render(Page, {
			data: buildData({
				month: '2025-07',
				oldestNavigableMonth: '2025-07',
				isCurrentMonth: false,
				streamCount: 4,
				rows: []
			})
		});

		const [previous, next] = atBoundary.container.querySelectorAll('a[aria-label]');
		expect(previous.hasAttribute('href')).toBe(false);
		expect(previous.getAttribute('aria-disabled')).toBe('true');
		expect(previous.getAttribute('tabindex')).toBe('-1');
		expect(previous.className).toContain('pointer-events-none');
		// Only the backward arrow is bounded.
		expect(next.hasAttribute('href')).toBe(true);
		expect(next.getAttribute('aria-disabled')).toBeNull();

		atBoundary.unmount();

		const insideWindow = await render(Page, {
			data: buildData({
				month: '2025-08',
				oldestNavigableMonth: '2025-07',
				isCurrentMonth: false,
				streamCount: 4,
				rows: []
			})
		});

		const [livePrevious] = insideWindow.container.querySelectorAll('a[aria-label]');
		expect(livePrevious.hasAttribute('href')).toBe(true);
		expect(livePrevious.getAttribute('aria-disabled')).toBeNull();
		expect(livePrevious.className).not.toContain('pointer-events-none');
	});

	// The STRICTLY older case, which the boundary test above cannot reach: the route redirects such a
	// month, so this state is only produced by a stale client-side navigation — but the predicate is
	// `<=`, and without this a regression to `===` would go green here and silently re-open the path
	// the redirect closes.
	it('keeps the previous arrow inert on a month strictly older than the boundary', async () => {
		const { container } = await render(Page, {
			data: buildData({
				month: '2024-06',
				oldestNavigableMonth: '2025-07',
				isCurrentMonth: false,
				streamCount: 4,
				rows: []
			})
		});

		const [previous] = container.querySelectorAll('a[aria-label]');
		expect(previous.hasAttribute('href')).toBe(false);
		expect(previous.getAttribute('aria-disabled')).toBe('true');
	});

	// I2. The whole point of the last assertion: a rowKey is built from `normalizeRecurringLabel`,
	// which collapses every non-letter run to a SPACE. HTML forbids whitespace in an `id`, and
	// aria-labelledby / aria-controls / aria-describedby are space-separated ID LISTS — so an id
	// with a space in it silently resolves to nothing when Task 8 wires focus to it.
	it('exposes the focus-target ids Task 8 needs, none of them containing whitespace', async () => {
		const ignoredRow = buildRow({
			rowKey: 'expense:salle de sport:2026-07-15:2',
			label: 'Salle de sport',
			dateIso: '2026-07-15',
			status: 'ignored',
			countsInRemainingTotal: false,
			appliedActionId: 'action-a'
		});
		const { container } = await render(Page, {
			data: buildData({
				streamCount: 3,
				rows: [
					buildRow({ rowKey: 'income:salaire acme:2026-07-03:1', label: 'Salaire ACME' }),
					ignoredRow
				]
			})
		});

		const list = container.querySelector('#bills-list');
		expect(list).not.toBeNull();
		expect(list?.getAttribute('tabindex')).toBe('-1');

		const rowNodes = container.querySelectorAll('[id^="bill-row-"]');
		expect(rowNodes.length).toBe(2);
		for (const node of rowNodes) {
			expect(node.getAttribute('tabindex')).toBe('-1');
			expect(node.id).not.toMatch(/\s/);
		}

		const restoreNodes = container.querySelectorAll('[id^="bill-restore-"]');
		expect(restoreNodes.length).toBe(1);
		expect(restoreNodes[0].id).not.toMatch(/\s/);
		// Built with the exported helper, so Task 8's focus call cannot use a different regex.
		expect(restoreNodes[0].id).toBe(`bill-restore-${toBillRowDomKey(ignoredRow.rowKey)}`);
		// The source key really does carry the characters this is protecting against.
		expect(ignoredRow.rowKey).toMatch(/\s/);
	});

	// The role="list" pattern is introduced by this page and used nowhere else in the codebase, so
	// the tree is asserted rather than assumed: one list per visible group, each named by its own
	// visible heading, and one listitem per visible row.
	it('builds one role="list" per group, each labelled by its visible heading', async () => {
		const { container } = await render(Page, {
			data: buildData({
				streamCount: 3,
				rows: [
					buildRow({
						rowKey: 'expense:assurance auto:2026-07-28:0',
						label: 'Assurance auto',
						dateIso: '2026-07-28',
						status: 'overdue',
						daysLate: 3
					}),
					buildRow(),
					buildRow({
						rowKey: 'income:salaire acme:2026-07-03:2',
						label: 'Salaire ACME',
						direction: 'income',
						dateIso: '2026-07-03',
						status: 'settled',
						settledKind: 'auto',
						amountCents: 320_000,
						countsInRemainingTotal: false
					})
				]
			})
		});

		const lists = container.querySelectorAll('[role="list"]');
		expect(lists.length).toBe(3);

		for (const list of lists) {
			const headingId = list.getAttribute('aria-labelledby');
			expect(headingId).toBeTruthy();
			const heading = container.querySelector(`#${headingId}`);
			expect(heading).not.toBeNull();
			expect(heading?.textContent?.trim().length).toBeGreaterThan(0);
			expect(list.querySelectorAll('[role="listitem"]').length).toBe(1);
		}

		expect(container.querySelectorAll('[role="listitem"]').length).toBe(3);
	});

	// F1 + G1, both written RED against the code of their day: the header, the settled heading and
	// the nothing-due title all branched on `isCurrentMonth` alone, so ONE click on "Période
	// précédente" rendered future-tense copy over a zero ("prévu en juin 0,00 € pour +0,00 €"); the
	// fix reached the desktop line only, and the `lg:hidden` mobile one kept saying "Reste à sortir
	// 0,00 €". Both surfaces are asserted from ONE render because `lg:hidden` is CSS — the node is in
	// the DOM, and in `textContent`, at every width.
	//
	// The zero is matched through `formatCents`, never typed out: `Intl` puts a NARROW NO-BREAK SPACE
	// (U+202F) before "€", so the hand-written literal '0,00 €' with an ASCII U+0020 could not match
	// anything and this assertion could never fail. Same fact, same workaround, as
	// UpcomingBillsCard.svelte.spec.ts.
	it('renders past-tense copy on a past month, never the future wording or a zeroed total, on EITHER surface', async () => {
		const { container } = await render(Page, {
			data: buildData({
				month: '2026-06',
				isCurrentMonth: false,
				isFutureMonth: false,
				streamCount: 9,
				remainingExpenseCents: 0,
				expectedIncomeCents: 0,
				rows: [
					buildRow({
						rowKey: 'expense:netflix:2026-06-30:0',
						dateIso: '2026-06-30',
						status: 'settled',
						settledKind: 'auto',
						countsInRemainingTotal: false
					})
				]
			})
		});

		const text = container.textContent ?? '';
		expect(text).not.toContain('prévu en');
		expect(text).not.toContain(formatCents(0));
		expect(text).not.toContain('Reste à payer');
		// The month is over: the headline is what it cost.
		expect(headline(container)).toEqual(['Payé en juin', formatCents(1349)]);
		// "Réglées ce mois" is false on a month that is over.
		expect(text).not.toContain('Réglées ce mois');
		expect(text).toContain('Réglées en juin');
	});

	// The other half of G1: the past-month branch must not depend on the total being zero, because it
	// is not always zero. A stream that stopped months ago still projects into this period and its
	// rows come back `overdue` / `countsInRemainingTotal: true`, so `remainingExpenseCents` is real —
	// and the header still owes no "reste à sortir" claim for a period that is over.
	it('drops the present-tense header on a past month even when its remaining total is NOT zero', async () => {
		const { container } = await render(Page, {
			data: buildData({
				month: '2026-06',
				isCurrentMonth: false,
				isFutureMonth: false,
				streamCount: 9,
				remainingExpenseCents: 41_230,
				expectedIncomeCents: 320_000,
				rows: [
					buildRow({
						rowKey: 'expense:netflix:2026-06-30:0',
						dateIso: '2026-06-30',
						status: 'overdue',
						daysLate: 31
					})
				]
			})
		});

		const text = container.textContent ?? '';
		expect(text).not.toContain('Reste à payer');
		expect(text).not.toContain('Prévu en');
		// Nothing was paid: the unpaid row must not be counted as « Payé en juin » either.
		expect(container.querySelector('[data-hero]')).toBeNull();
	});

	// The page half of `formatAmountRangeBounds`: only the widget's use of the shared helper is
	// exercised today. Asserted on a PAST month, where the row still has to render its bounds.
	it('prints a variable amount as a range with one currency symbol, on a past month too', async () => {
		const { container } = await render(Page, {
			data: buildData({
				month: '2026-06',
				isCurrentMonth: false,
				isFutureMonth: false,
				streamCount: 2,
				remainingExpenseCents: 0,
				rows: [
					buildRow({
						rowKey: 'expense:edf:2026-06-15:0',
						label: 'EDF',
						dateIso: '2026-06-15',
						status: 'settled',
						settledKind: 'auto',
						countsInRemainingTotal: false,
						amountCents: -7_400,
						averageAmountCents: 8_500,
						minAmountCents: 7_400,
						maxAmountCents: 9_600,
						variability: 'variable'
					})
				]
			})
		});

		const { min, max } = formatAmountRangeBounds(7_400, 9_600, '−', 'fr');
		const text = container.textContent ?? '';
		// Built through the helper, not typed: fr's grouping and currency spaces are non-ASCII.
		expect(text).toContain(`${min} à ${max}`);
		// The symbol appears once in the range; the sign is on both bounds.
		expect(min).not.toContain('€');
		expect(max).toContain('€');
		expect(min.startsWith('−')).toBe(true);
		expect(max.startsWith('−')).toBe(true);
	});

	it('titles an empty past month without claiming anything is still expected', async () => {
		const { container } = await render(Page, {
			data: buildData({
				month: '2026-06',
				isCurrentMonth: false,
				isFutureMonth: false,
				streamCount: 4,
				remainingExpenseCents: 0,
				rows: []
			})
		});

		const text = container.textContent ?? '';
		expect(text).not.toContain('Rien de prévu en');
		expect(text).toContain('Aucune échéance en juin');
	});

	// The future month keeps the wording the design specifies for it (plate B2).
	it('keeps the future wording on a future month', async () => {
		const { container } = await render(Page, {
			data: buildData({
				month: '2026-08',
				isCurrentMonth: false,
				isFutureMonth: true,
				streamCount: 9,
				remainingExpenseCents: 41_230,
				expectedIncomeCents: 320_000,
				rows: [buildRow({ rowKey: 'expense:netflix:2026-08-31:0', dateIso: '2026-08-31' })]
			})
		});

		expect(headline(container)).toEqual(['Prévu en août', formatCents(41_230)]);
	});

	it('leads with what is left to pay, the next payment and what is to come in', async () => {
		const { container } = await render(Page, {
			data: buildData({
				remainingExpenseCents: 7_849,
				expectedIncomeCents: 15_000,
				rows: [
					buildRow({
						rowKey: 'income:refund:2026-07-31:0',
						label: 'Refund',
						direction: 'income',
						amountCents: 15_000
					}),
					buildRow({
						rowKey: 'expense:gym:2026-07-28:0',
						label: 'Gym',
						dateIso: '2026-07-28',
						status: 'overdue',
						daysLate: 3
					}),
					buildRow({ rowKey: 'expense:guess:x:0', label: 'Guess', tier: 'uncertain' }),
					buildRow({ rowKey: 'expense:netflix:x:0', label: 'Netflix' })
				]
			})
		});

		expect(headline(container)).toEqual(['Reste à payer ce mois', formatCents(7_849)]);
		const figures = [...container.querySelectorAll('[data-hero] dt')].map(
			(node) => node.textContent
		);
		// Neither the late one, which has its own group, nor one that may not come.
		expect(figures).toEqual(['Reste à payer ce mois', 'Prochaine : Netflix', 'À recevoir']);
		const values = [...container.querySelectorAll('[data-hero] dd')].map((node) =>
			node.textContent?.trim()
		);
		expect(values).toEqual([formatCents(7_849), "Aujourd'hui", formatCents(15_000)]);
		expect(container.querySelector('[data-hero] [data-month-strip]')).not.toBeNull();
	});

	it('takes a payment marked paid ahead of time out of the open groups of a future month', async () => {
		const { container } = await render(Page, {
			data: buildData({
				month: '2026-08',
				isCurrentMonth: false,
				isFutureMonth: true,
				remainingExpenseCents: 1_349,
				rows: [
					buildRow({
						rowKey: 'expense:loyer:2026-08-05:0',
						label: 'Loyer',
						dateIso: '2026-08-05',
						status: 'settled',
						settledKind: 'manual',
						amountCents: -98_000,
						averageAmountCents: 98_000,
						countsInRemainingTotal: false
					}),
					buildRow({ dateIso: '2026-08-31' })
				]
			})
		});

		const group = (id: string) => container.querySelector(`#bills-group-${id}`);
		expect(group('later')?.textContent).toContain('Plus tard en août · 1');
		expect(group('later')?.nextElementSibling?.textContent).toBe(`−${formatCents(1_349)}`);
		expect(group('settled')?.textContent).toContain('Réglées en août · 1');
	});

	it('leads a past month with what came in when nothing was paid out', async () => {
		const { container } = await render(Page, {
			data: buildData({
				month: '2026-06',
				isCurrentMonth: false,
				remainingExpenseCents: 0,
				rows: [
					buildRow({
						direction: 'income',
						status: 'settled',
						settledKind: 'auto',
						dateIso: '2026-06-01',
						amountCents: 285_000,
						averageAmountCents: 285_000,
						countsInRemainingTotal: false
					})
				]
			})
		});

		expect(container.querySelector('[data-hero]')?.textContent).toContain(formatCents(285_000));
		expect(container.querySelector('[data-month-strip]')).not.toBeNull();
	});

	it('tells the average of a variable amount on a phone too, since the total counts it', async () => {
		const { container } = await render(Page, {
			data: buildData({
				rows: [
					buildRow({
						variability: 'variable',
						minAmountCents: 7_400,
						maxAmountCents: 9_600,
						averageAmountCents: 8_500
					})
				]
			})
		});

		const phoneRow = [...container.querySelectorAll('button')].find((button) =>
			button.textContent?.includes('Netflix')
		);
		expect(phoneRow?.textContent).toContain(`moy. ${formatCents(8_500)}`);
	});

	it('gives each group what it takes out, the open groups adding up to the headline', async () => {
		const { container } = await render(Page, {
			data: buildData({
				remainingExpenseCents: 6_349,
				rows: [
					buildRow({
						rowKey: 'expense:gym:x:0',
						dateIso: '2026-07-28',
						status: 'overdue',
						daysLate: 3,
						amountCents: -5_000,
						averageAmountCents: 5_000
					}),
					buildRow({ rowKey: 'expense:netflix:x:0' }),
					buildRow({
						rowKey: 'expense:rent:x:0',
						dateIso: '2026-07-05',
						status: 'settled',
						settledKind: 'auto',
						countsInRemainingTotal: false,
						amountCents: -98_000,
						averageAmountCents: 97_000
					})
				]
			})
		});

		const subtotal = (id: string) =>
			container.querySelector(`#bills-group-${id} + span`)?.textContent?.trim();
		expect(subtotal('overdue')).toBe(`−${formatCents(5_000)}`);
		expect(subtotal('soon')).toBe(`−${formatCents(1_349)}`);
		// What was really paid, not the usual amount.
		expect(subtotal('settled')).toBe(`−${formatCents(98_000)}`);
	});

	// ─── Row actions ──────────────────────────────────────────────────────────

	/** Locked decision: exactly these four, in this order, on both surfaces. */
	const LOCKED_ACTIONS = [
		'Marquer comme payée',
		'Ignorer cette occurrence',
		'Voir les transactions liées',
		'Ne plus détecter ce flux'
	];

	function isRose(element: Element): boolean {
		return element.className.includes('text-rose-600');
	}

	it('renders exactly the four locked actions, in order, in the desktop row menu, only the last in rose', async () => {
		// The desktop cell is `hidden lg:grid`; the suite's beforeEach already puts the viewport at
		// 1280 so its trigger is not display:none and a role-based query can reach it.
		await render(Page, { data: buildData() });

		// Named per row, not "Actions de l'échéance": a page of them would otherwise expose several
		// controls sharing one accessible name.
		const trigger = page.getByRole('button', { name: 'Actions pour Netflix' });
		await expect.element(trigger).toBeInTheDocument();
		await userEvent.click(trigger);

		// Bits UI portals the panel out of the render container, so this reads the document.
		const items = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')];
		expect(items.map((item) => item.textContent?.trim())).toEqual(LOCKED_ACTIONS);
		expect(items.filter(isRose).length).toBe(1);
		expect(isRose(items[3])).toBe(true);

		// The third is a real link to the transactions page, filtered by the stream's recorded
		// anchor IDS. The raw bank label must not appear in the URL at all — that is the whole
		// point of the id-based link (browser history, reverse-proxy access logs).
		const href = items[2].getAttribute('href');
		expect(href).toBe(`/transactions?ids=${encodeURIComponent('transaction-1,transaction-2')}`);
		expect(href).not.toContain('NETFLIX');
	});

	it('links to no transaction at all when the stream has no recorded anchor, never to every transaction', async () => {
		// A malformed or empty anchor cell must produce `?ids=` (which the server reads as "match
		// nothing"), never a bare `/transactions` showing the user's whole history under a label
		// that promises the bill's own occurrences.
		const base = buildRow();
		await render(Page, {
			data: buildData({
				rows: [
					buildRow({ actionPayload: { ...base.actionPayload, anchorTransactionIds: 'not json' } })
				]
			})
		});

		const trigger = page.getByRole('button', { name: 'Actions pour Netflix' });
		await userEvent.click(trigger);

		const items = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')];

		expect(items[2].getAttribute('href')).toBe('/transactions?ids=');
	});

	it('opens the mobile action sheet from the row, with the same four actions in the same order', async () => {
		// 390px, design planche C1. Set explicitly because the viewport is shared across tests in a
		// file and the desktop menu test above widens it.
		await page.viewport(390, 844);
		const { container } = await render(Page, { data: buildData() });

		// One focusable control per mobile row (design C1), distinguished from the desktop cell by
		// its breakpoint class rather than by its text.
		const rowButton = [...container.querySelectorAll('button')].find((button) =>
			button.className.includes('lg:hidden')
		);
		expect(rowButton).toBeTruthy();
		await userEvent.click(rowButton!);

		const sheet = document.querySelector('[role="dialog"][aria-label="Netflix"]');
		expect(sheet).not.toBeNull();
		// The sheet's own header line: date · amount · lateness.
		expect(sheet?.textContent).toContain('Attendue le');

		// Enumerated structurally, NOT filtered down to the expected labels first: filtering would
		// make a fifth action — including a rose one — invisible to this assertion and to the rose
		// count computed from it. The close button of the sheet, without text, is taken off by name.
		const items = [...(sheet?.querySelectorAll('button, a') ?? [])].filter(
			(item) => item.getAttribute('aria-label') !== m.common_close()
		);
		expect(items.map((item) => item.textContent?.trim())).toEqual(LOCKED_ACTIONS);
		expect(items.filter(isRose).length).toBe(1);
		expect(isRose(items[3])).toBe(true);
		// 52px, above the 44px minimum (design C2).
		for (const item of items) expect(item.className).toContain('min-h-[52px]');
	});

	// Closing the sheet empties the row it was opened on, so an action that reads the row after that
	// acts on nothing: « Marquer comme payée » took the whole page down on a phone.
	describe('an action chosen in the mobile sheet acts on the row it was opened on', () => {
		async function chooseInSheet(position: number) {
			await page.viewport(390, 844);
			const { container } = await render(Page, { data: buildData() });
			const rowButton = [...container.querySelectorAll('button')].find((button) =>
				button.className.includes('lg:hidden')
			);
			await userEvent.click(rowButton!);
			const sheet = document.querySelector('[role="dialog"][aria-label="Netflix"]');
			const actions = [...sheet!.querySelectorAll('button, a')].filter(
				(item) => item.getAttribute('aria-label') !== m.common_close()
			);
			await userEvent.click(actions[position]);
			await expect
				.poll(() => document.querySelector('[role="dialog"][aria-label="Netflix"]'))
				.toBeNull();
		}

		it('marks it paid', async () => {
			const requestSubmit = vi
				.spyOn(HTMLFormElement.prototype, 'requestSubmit')
				.mockImplementation(() => {});
			try {
				await chooseInSheet(0);
				await expect.poll(() => requestSubmit.mock.contexts.length).toBe(1);
				expect((requestSubmit.mock.contexts[0] as HTMLFormElement).id).toBe(
					`bill-paid-${toBillRowDomKey(buildRow().rowKey)}`
				);
			} finally {
				requestSubmit.mockRestore();
			}
		});

		it.each([
			['ignores it', 1],
			['excludes it', 3]
		])('%s, behind a confirmation that names it', async (_name, position) => {
			await chooseInSheet(position);
			await expect
				.poll(() => document.querySelector('[role="dialog"]')?.textContent ?? '')
				.toContain('Netflix');
		});
	});

	it('gives a settled row no action surface at all, and an ignored row only its restore link', async () => {
		const { container } = await render(Page, {
			data: buildData({
				streamCount: 2,
				rows: [
					buildRow({
						rowKey: 'income:salaire acme:2026-07-03:0',
						label: 'Salaire ACME',
						direction: 'income',
						dateIso: '2026-07-03',
						status: 'settled',
						settledKind: 'auto',
						amountCents: 320_000,
						countsInRemainingTotal: false
					}),
					buildRow({
						rowKey: 'expense:salle de sport:2026-07-15:1',
						label: 'Salle de sport',
						dateIso: '2026-07-15',
						status: 'ignored',
						countsInRemainingTotal: false,
						appliedActionId: 'action-a'
					})
				]
			})
		});

		expect(container.querySelector('button[aria-haspopup="menu"]')).toBeNull();
		expect(container.textContent).not.toContain('Marquer payé');

		// The restore link is a real submit control now, not the disabled placeholder Task 7 shipped.
		const restore = container.querySelector<HTMLButtonElement>('[id^="bill-restore-"]');
		expect(restore).not.toBeNull();
		expect(restore?.tagName).toBe('BUTTON');
		expect(restore?.getAttribute('type')).toBe('submit');
		expect(restore?.disabled).toBe(false);
		expect(restore?.closest('form')?.getAttribute('action')).toBe('?/undoAction');
	});

	// #1842: once the notice with « Annuler » is gone, the row itself takes the mistake back.
	it('takes back a payment marked paid by hand, never one a transaction settled', async () => {
		const settled = { status: 'settled', countsInRemainingTotal: false } as const;
		const { container } = await render(Page, {
			data: buildData({
				streamCount: 2,
				rows: [
					buildRow({ rowKey: 'expense:eau:2026-07-03:0', ...settled, settledKind: 'auto' }),
					buildRow({
						rowKey: 'expense:gaz:2026-07-05:1',
						label: 'Gaz de Bordeaux',
						...settled,
						settledKind: 'manual',
						appliedActionId: 'action-paid'
					})
				]
			})
		});

		const forms = [...container.querySelectorAll('#bills-list form')];
		expect(forms.map((form) => form.textContent?.trim())).toEqual([
			// Every row has the same visible word, so the name read aloud carries the payment.
			'Marquer non payé Gaz de Bordeaux'
		]);
		expect(forms[0].getAttribute('action')).toBe('?/undoAction');
		expect(forms[0].querySelector<HTMLInputElement>('[name="actionId"]')?.value).toBe(
			'action-paid'
		);
		expect(forms[0].closest('[role="listitem"]')?.id).toBe('bill-row-expense-gaz-2026-07-05-1');
	});

	it('posts the stored payload without normalizedLabel', async () => {
		const { container } = await render(Page, { data: buildData() });

		const form = container.querySelector<HTMLFormElement>('form[action="?/markPaid"]');
		expect(form).not.toBeNull();
		const names = [...form!.querySelectorAll('input[type="hidden"]')].map((input) =>
			input.getAttribute('name')
		);
		// The server recomputes it from the label it stores and the field was removed from the input
		// type, so posting it would be a value silently ignored.
		expect(names).not.toContain('normalizedLabel');
		expect(names).toEqual([
			'direction',
			'label',
			'displayLabel',
			'anchorTransactionIds',
			'dueDate',
			'cadence'
		]);
		expect(form!.querySelector('input[name="label"]')?.getAttribute('value')).toBe('NETFLIX.COM');
	});

	it('announces a successful action in a polite live region and offers the undo', async () => {
		const { container } = await render(Page, {
			data: buildData(),
			form: { billAction: { kind: 'ignore', actionId: 'action-1', month: '2026-07', label: '' } }
		});

		const banner = container.querySelector('[role="status"][aria-live="polite"]');
		expect(banner).not.toBeNull();
		expect(banner?.textContent).toContain('Échéance ignorée pour juillet 2026');

		// The undo posts through a form OUTSIDE the banner: AlertBanner renders a <p>, and a <form>
		// start tag would close it in the HTML parser.
		const undo = [...(banner?.querySelectorAll('button') ?? [])].find(
			(button) => button.textContent?.trim() === 'Annuler'
		);
		expect(undo?.getAttribute('form')).toBe('bill-undo-banner');
		expect(banner?.querySelector('form')).toBeNull();
		expect(container.querySelector('#bill-undo-banner')?.getAttribute('action')).toBe(
			'?/undoAction'
		);
	});

	// ─── Focus after a mutation lands in the COLLAPSED settled group ──────────
	//
	// Written red first. Both "ignorer" and "marquer payée" move the row into the settled group,
	// which renders only its first SUMMARY_ROWS rows — design plate B1's own month is
	// "Réglées ce mois · 5". Past that cut the focus target is never rendered, `getElementById`
	// returns null and the optional call no-ops, so focus silently falls to <body>. The page now
	// expands the group before moving focus; without that, both assertions below report BODY.

	/** Four already-settled rows, so anything joining them lands past the collapse cut. */
	function settledFillers(): UpcomingBillRowView[] {
		return [0, 1, 2, 3].map((index) =>
			buildRow({
				rowKey: `expense:filler ${index}:2026-07-0${index + 1}:${index}`,
				label: `Filler ${index}`,
				dateIso: `2026-07-0${index + 1}`,
				status: 'settled',
				settledKind: 'auto',
				countsInRemainingTotal: false
			})
		);
	}

	const NETFLIX_DOM_KEY = toBillRowDomKey(buildRow().rowKey);

	it('moves focus to the restore link after an ignore, even when the row lands past the settled cut', async () => {
		const before = buildData({ streamCount: 5, rows: [...settledFillers(), buildRow()] });
		const after = buildData({
			streamCount: 5,
			rows: [
				...settledFillers(),
				buildRow({ status: 'ignored', countsInRemainingTotal: false, appliedActionId: 'action-1' })
			]
		});
		const { rerender } = await render(Page, { data: before });

		// Through the real surface: the menu item is what opens the dialog whose form is enhanced.
		await userEvent.click(page.getByRole('button', { name: 'Actions pour Netflix' }));
		await userEvent.click(page.getByRole('menuitem', { name: 'Ignorer cette occurrence' }));

		// `update()` is the server round trip: it swaps in the post-mutation data, which also makes
		// the period effect fire for real — that effect resets the expansion flag, and the order it
		// runs in relative to the focus move is precisely what this pins.
		await runSubmit('?/ignoreOccurrence', async () => {
			await rerender({ data: after });
		});

		expect(document.activeElement?.id).toBe(`bill-restore-${NETFLIX_DOM_KEY}`);
		expect(document.activeElement?.tagName).not.toBe('BODY');
	});

	it('moves focus to the row container after a mark paid, even when the row lands past the settled cut', async () => {
		const before = buildData({ streamCount: 5, rows: [...settledFillers(), buildRow()] });
		const after = buildData({
			streamCount: 5,
			rows: [
				...settledFillers(),
				buildRow({ status: 'settled', settledKind: 'manual', countsInRemainingTotal: false })
			]
		});
		const { rerender } = await render(Page, { data: before });

		await runSubmit('?/markPaid', async () => {
			await rerender({ data: after });
		});

		expect(document.activeElement?.id).toBe(`bill-row-${NETFLIX_DOM_KEY}`);
		expect(document.activeElement?.tagName).not.toBe('BODY');
	});

	// ─── The two confirmation dialogs ─────────────────────────────────────────

	/** Opens a row menu item that leads to a ConfirmDialog. */
	async function openDialogItem(name: string) {
		await userEvent.click(page.getByRole('button', { name: 'Actions pour Netflix' }));
		await userEvent.click(page.getByRole('menuitem', { name }));
	}

	function confirmButton(container: HTMLElement, label: string): HTMLButtonElement {
		const button = [...container.querySelectorAll('button')].find(
			(candidate) => candidate.textContent?.trim() === label
		);
		expect(button).toBeTruthy();
		return button as HTMLButtonElement;
	}

	it('confirms an ignore with the design copy, the lime primary final button, and a form posting ?/ignoreOccurrence', async () => {
		const { container } = await render(Page, { data: buildData() });
		await openDialogItem('Ignorer cette occurrence');

		expect(container.textContent).toContain('Ignorer cette occurrence ?');
		// The reappearance clause was dropped: the cadence can be quarterly or yearly, and naming a
		// return month would be a claim the copy cannot keep for five cadences.
		expect(container.textContent).toContain(
			"« Netflix » ne sera pas comptée pour juillet 2026. Le rythme détecté n'est pas modifié."
		);
		expect(container.textContent).not.toContain('réapparaîtra');

		const confirm = confirmButton(container, 'Ignorer pour juillet');
		// Locked design point: ignoring is reversible and local to one period, so the final button is
		// the default primary, never the rose reserved for the destructive action.
		expect(confirm.className).toContain('bg-primary');
		expect(confirm.className).not.toContain('bg-rose-600');

		// `button.form` is the browser's own form-association resolution, so this fails the day the
		// button stops being inside (or associated with) the wrapping form — the whole-feature-dead
		// mode a Modal gaining a portal would introduce.
		expect(confirm.type).toBe('submit');
		expect(confirm.form?.getAttribute('action')).toBe('?/ignoreOccurrence');
		expect(confirm.form?.querySelector('input[name="dueDate"]')?.getAttribute('value')).toBe(
			TODAY_ISO
		);
	});

	it('confirms an exclude in ROSE, with a form posting ?/excludeStream and carrying no due date', async () => {
		const { container } = await render(Page, { data: buildData() });
		await openDialogItem('Ne plus détecter ce flux');

		expect(container.textContent).toContain('Ne plus détecter « Netflix » ?');
		expect(outcomes(container)).toEqual([
			['Échéances à venir', 'Masquées'],
			['Transactions', 'Conservées']
		]);

		const confirm = confirmButton(container, 'Ne plus détecter');
		// The one destructive action, and the only rose one.
		expect(confirm.className).toContain('bg-rose-600');
		expect(confirm.className).not.toContain('bg-primary');

		expect(confirm.type).toBe('submit');
		expect(confirm.form?.getAttribute('action')).toBe('?/excludeStream');
		// An exclude targets the whole stream; the service refuses one carrying a due date, so the
		// field must be absent rather than empty.
		expect(confirm.form?.querySelector('input[name="dueDate"]')).toBeNull();
	});

	it('does not show a previous action failure inside a freshly opened dialog', async () => {
		const { container } = await render(Page, {
			data: buildData(),
			form: { billError: 'Échéance introuvable ou déjà obsolète. Rechargez la page.' }
		});
		expect(container.textContent).toContain('Échéance introuvable');

		await openDialogItem('Ignorer cette occurrence');

		// The message belonged to the mark-paid that failed, not to this confirmation.
		expect(container.textContent).not.toContain('Échéance introuvable');
	});

	// ─── The excluded-streams escape hatch (B3-b) ─────────────────────────────
	//
	// "Ne plus détecter ce flux" removes the stream from every list, so before this section the
	// decision was invisible and therefore permanent in practice.

	const EXCLUDED = [
		{ actionId: 'action-x', label: 'Netflix', initials: 'NF' },
		{ actionId: 'action-y', label: 'Spotify', initials: 'SP' }
	];

	it('lists excluded streams in a section collapsed by default, restorable through ?/undoAction', async () => {
		const { container } = await render(Page, { data: buildData({ excludedStreams: EXCLUDED }) });

		const toggle = container.querySelector<HTMLButtonElement>('#bills-excluded-toggle');
		expect(toggle?.getAttribute('aria-expanded')).toBe('false');
		expect(toggle?.textContent).toContain('Détection désactivée · 2');

		const list = container.querySelector<HTMLElement>('#bills-excluded-list');
		// Collapsed but PRESENT: `aria-controls` must resolve to a real element in both states, and a
		// removed node resolves to nothing.
		expect(toggle?.getAttribute('aria-controls')).toBe('bills-excluded-list');
		expect(list?.hidden).toBe(true);
		// Same read structure as the bill groups above: a named list of listitems.
		expect(list?.getAttribute('role')).toBe('list');
		expect(list?.getAttribute('aria-labelledby')).toBe('bills-excluded-heading');
		expect(container.querySelector('#bills-excluded-heading')).not.toBeNull();

		await userEvent.click(page.getByRole('button', { name: /Détection désactivée/ }));
		expect(toggle?.getAttribute('aria-expanded')).toBe('true');
		expect(list?.hidden).toBe(false);

		// The restore reuses the EXISTING undo action; no second endpoint was added for it.
		const forms = [...(list?.querySelectorAll('form') ?? [])];
		expect(forms.map((form) => form.getAttribute('action'))).toEqual([
			'?/undoAction',
			'?/undoAction'
		]);
		expect(forms[0].querySelector('input[name="actionId"]')?.getAttribute('value')).toBe(
			'action-x'
		);
		// "Rétablir" alone would name both rows identically.
		expect(forms[0].textContent).toContain('Rétablir la détection de Netflix');
		expect(forms[1].textContent).toContain('Rétablir la détection de Spotify');
	});

	it('draws fifty late payments of a long month, counts them all, and links to the next page', async () => {
		const rows = Array.from({ length: 120 }, (_, i) =>
			buildRow({ rowKey: `late:${i}`, status: 'overdue', daysLate: 3 })
		);
		const { container } = await render(Page, { data: buildData({ rows }) });
		const group = container.querySelector('section:has(> div > #bills-group-overdue)')!;

		expect(group.querySelectorAll('[role=listitem]')).toHaveLength(50);
		expect(group.querySelector('h2')?.textContent).toContain('120');
		const links = [...group.querySelectorAll('nav a[href]')].map((link) =>
			link.getAttribute('href')
		);
		expect(links).toHaveLength(1);
		expect(links[0]).toMatch(/\?overdue=2#bills-group-overdue$/);
	});

	it('draws no pager for fifty', async () => {
		const rows = Array.from({ length: 50 }, (_, i) =>
			buildRow({ rowKey: `late:${i}`, status: 'overdue' })
		);
		const { container } = await render(Page, { data: buildData({ rows }) });
		expect(container.querySelectorAll('#bills-list [role=listitem]')).toHaveLength(50);
		expect(container.querySelector('#bills-list nav')).toBeNull();
	});

	it('opens the settled payments when the address names a page of them, folded otherwise', async () => {
		const rows = Array.from({ length: 60 }, (_, i) =>
			buildRow({ rowKey: `paid:${i}`, status: 'settled', settledKind: 'auto' })
		);
		const shown = (container: Element) =>
			container.querySelectorAll('#bills-list [role=listitem]').length;
		const folded = await render(Page, { data: buildData({ rows }) });
		expect(shown(folded.container)).toBe(3);
		expect(folded.container.querySelector('#bills-list nav')).toBeNull();
		// Fifty of them open, not the 57 others.
		expect(folded.container.textContent).toContain(m.common_see_all({ count: 60 }));
		folded.unmount();

		const { container } = await render(Page, {
			data: buildData({ rows }, new URLSearchParams('settled=2'))
		});
		expect(shown(container)).toBe(10);
	});

	it('keeps the settled payments open when another group turns its page', async () => {
		const rows = [
			...Array.from({ length: 60 }, (_, i) => buildRow({ rowKey: `late:${i}`, status: 'overdue' })),
			...Array.from({ length: 5 }, (_, i) =>
				buildRow({ rowKey: `paid:${i}`, status: 'settled', settledKind: 'auto' })
			)
		];
		const { container } = await render(Page, { data: buildData({ rows }) });
		const next = () =>
			container
				.querySelector('nav[aria-labelledby="bills-group-overdue"] a[href]')
				?.getAttribute('href');
		expect(next()).toMatch(/\?overdue=2#/);
		await userEvent.click(
			page.getByRole('button', { name: m.bills_settled_show_more_many({ count: 2 }) })
		);
		expect(next()).toMatch(/\?settled=1&overdue=2#/);
	});

	it('shows three excluded streams once open, and the others on demand', async () => {
		const excludedStreams = Array.from({ length: 40 }, (_, i) => ({
			actionId: `action-${i}`,
			label: `Flux ${i}`,
			initials: 'FL'
		}));
		const { container } = await render(Page, { data: buildData({ excludedStreams }) });
		const rows = () => container.querySelectorAll('#bills-excluded-list [role=listitem]').length;
		const more = page.getByRole('button', { name: m.common_see_all({ count: 40 }) });
		expect(more.elements()).toEqual([]);
		await userEvent.click(page.getByRole('button', { name: /Détection désactivée/ }));
		expect(rows()).toBe(3);
		await userEvent.click(more);
		expect(rows()).toBe(40);
	});

	it('collapses again on a second toggle', async () => {
		const { container } = await render(Page, { data: buildData({ excludedStreams: EXCLUDED }) });
		const toggle = container.querySelector<HTMLButtonElement>('#bills-excluded-toggle');
		const list = container.querySelector<HTMLElement>('#bills-excluded-list');

		await userEvent.click(page.getByRole('button', { name: /Détection désactivée/ }));
		expect(toggle?.getAttribute('aria-expanded')).toBe('true');

		// Only the opening direction was covered; a toggle that latches open is a real bug shape.
		await userEvent.click(page.getByRole('button', { name: /Détection désactivée/ }));
		expect(toggle?.getAttribute('aria-expanded')).toBe('false');
		expect(list?.hidden).toBe(true);
	});

	it('is the section heading, so it appears in the page heading outline', async () => {
		const { container } = await render(Page, { data: buildData({ excludedStreams: EXCLUDED }) });

		// A bare <button> would leave the section out of the outline entirely, unlike every bill group.
		const heading = container.querySelector('h2 > #bills-excluded-toggle');
		expect(heading).not.toBeNull();
	});

	/**
	 * The moment this escape hatch matters most: excluding the only detected stream drives
	 * `streamCount` to 0, which puts the page in its "nothing has ever been detected" empty state.
	 * The section is a sibling of `#bills-list` rather than a child, so it survives that branch — but
	 * that is a claim about markup placement and nothing else covered it.
	 */
	it('still renders the excluded section in the no-stream-at-all empty state', async () => {
		const { container } = await render(Page, {
			data: buildData({ streamCount: 0, rows: [], excludedStreams: [EXCLUDED[0]] })
		});

		expect(container.textContent).toContain('Le moteur observe encore');
		expect(container.querySelector('#bills-excluded-toggle')).not.toBeNull();
		expect(container.textContent).toContain('Détection désactivée · 1');
	});

	/**
	 * F1: the cap counts EVERY kind, so it is reachable with zero exclusions (40 streams × 12 months
	 * of ignores is 480, all still live). The copy must therefore not rest on a section that is not
	 * on the page in that exact case.
	 */
	it('states the cap error truthfully when no excluded section is rendered', async () => {
		const { container } = await render(Page, {
			data: buildData({ excludedStreams: [] }),
			form: { billError: m.upcoming_bills_error_action_limit() }
		});

		expect(container.querySelector('#bills-excluded-toggle')).toBeNull();
		const banner = container.querySelector('[role="alert"]');
		// The real cutoff (computeInertActionCutoff) is ~12.5 months, not a clean year, so the copy
		// says "the oldest" rather than naming a duration it does not honour.
		expect(banner?.textContent).toContain('plus anciennes');
		// The remedy must be available in every reachable state: undoing a decision always is, the
		// "Détection désactivée" section is not (it renders only with at least one exclusion).
		expect(banner?.textContent).toContain('annulez des décisions');
		expect(banner?.textContent).not.toContain('Détection désactivée');
		expect(banner?.textContent).not.toContain("Annulez-en une avant d'en ajouter une nouvelle");
	});

	it('renders no excluded section at all when the user holds no exclusion', async () => {
		const { container } = await render(Page, { data: buildData() });

		expect(container.querySelector('#bills-excluded-toggle')).toBeNull();
		expect(container.textContent).not.toContain('Détection désactivée');
	});

	it('moves focus to the list when the last exclusion is restored', async () => {
		const before = buildData({ excludedStreams: [EXCLUDED[0]] });
		const after = buildData();
		const { rerender } = await render(Page, { data: before });

		// The section disappears with its last row, so the focus target chosen at render is the list —
		// not the toggle, which is exactly the node that has just been removed.
		await runSubmit('?/undoAction', async () => {
			await rerender({ data: after });
		});

		expect(document.activeElement?.id).toBe('bills-list');
		expect(document.activeElement?.tagName).not.toBe('BODY');
	});

	it('keeps focus on the toggle when an exclusion remains', async () => {
		const before = buildData({ excludedStreams: EXCLUDED });
		const after = buildData({ excludedStreams: [EXCLUDED[1]] });
		const { rerender } = await render(Page, { data: before });

		const first = submitted.filter((entry) => entry.node.getAttribute('action') === '?/undoAction');
		expect(first).toHaveLength(2);
		const callback = first[0].submit({} as Parameters<SubmitFunction>[0]);
		if (typeof callback !== 'function') throw new Error('submit function returned no callback');
		await callback({
			result: { type: 'success', status: 200 },
			update: async () => {
				await rerender({ data: after });
			}
		} as unknown as Parameters<Exclude<Awaited<ReturnType<SubmitFunction>>, void>>[0]);

		expect(document.activeElement?.id).toBe('bills-excluded-toggle');
	});

	// Both layouts render simultaneously (see the desktop/mobile duplication note in CLAUDE.md's
	// backlog), so a transfer row is expected to carry the badge TWICE — asserted as a count, not
	// with `.first()`, so a badge that only reached one of the two copies goes red.
	it('badges a transfer row in both the desktop and the mobile layout', async () => {
		const { container } = await render(Page, {
			data: buildData({ rows: [buildRow({ nature: 'transfer' })] })
		});

		// Innermost match only: the snippet wraps `Badge` in a `shrink-0` span and `Badge` renders a
		// span of its own, so a plain text filter counts each badge twice and would still read "2"
		// if only ONE layout carried it.
		const badges = [...container.querySelectorAll('span')].filter(
			(node) =>
				node.textContent?.trim() === m.nature_transfer() && node.querySelector('span') === null
		);
		expect(badges).toHaveLength(2);
	});

	it('leaves an ordinary expense row untagged', async () => {
		const { container } = await render(Page, {
			data: buildData({ rows: [buildRow({ nature: 'spending' })] })
		});

		expect(container.textContent).not.toContain(m.nature_spending());
	});

	it('surfaces an action failure as an error banner rather than a success one', async () => {
		const { container } = await render(Page, {
			data: buildData(),
			form: { billError: 'Décision introuvable.' }
		});

		const banner = container.querySelector('[role="alert"]');
		expect(banner?.textContent).toContain('Décision introuvable.');
		expect(container.querySelector('[role="status"][aria-live="polite"]')).toBeNull();
	});
});

/**
 * The RENDERED text, not the DOM's. Both breakpoint chromes are in the tree at every width (one
 * `hidden lg:block`, one `lg:hidden`), so `textContent` at 390 also reads the desktop table and the
 * viewport parameter separates nothing — measured: breaking the desktop cell alone reddened the
 * 390 case too. `innerText` is what the browser actually paints, so each width now answers for its
 * own markup.
 */
function visibleText(container: HTMLElement): string {
	return container.innerText;
}

/**
 * `UNCLASSIFIED_CATEGORY` is a technical slug, never a name (domain/categories.ts). Measured on
 * 0.14.0: this page printed "Prélèvement · le 12 de chaque mois · uncategorized" on both
 * breakpoints, and the répartition badge beside it printed the slug again per part.
 *
 * Both widths are asserted because they are DIFFERENT code — `mobileSubLineTail` builds a string,
 * the desktop sub-line interpolates `row.category` inline — so a fix to one leaves the other
 * shipping, which is the shape #334 and the occluded footer both took.
 */
describe('/upcoming-bills — the unclassified sentinel is never printed raw', () => {
	const unclassifiedRow = () =>
		buildRow({
			category: UNCLASSIFIED_CATEGORY,
			splitIndicator: {
				dominantCategory: UNCLASSIFIED_CATEGORY,
				dominantNature: 'spending' as const,
				otherCategoryCount: 1,
				partCount: 2,
				parts: [
					{ category: UNCLASSIFIED_CATEGORY, amountCents: -799 },
					{ category: 'Abonnements', amountCents: -550 }
				]
			},
			splitIndicatorIsInherited: false,
			status: 'settled',
			settledKind: 'auto'
		});

	/**
	 * Separates "the sub-line prints the stored slug" from "it prints the display name". The
	 * positive half is what makes the negative half a finding: a page that rendered nothing at all
	 * would satisfy `not.toContain` on its own.
	 */
	it.each([
		[1280, 900],
		[390, 844]
	])('shows the display name, not the slug, at %ix%i', async (width, height) => {
		expect.assertions(2);
		await page.viewport(width, height);

		const { container } = await render(Page, { data: buildData({ rows: [unclassifiedRow()] }) });

		const rendered = visibleText(container as HTMLElement);
		expect(rendered).toContain(m.common_category_uncategorized());
		expect(rendered).not.toContain(UNCLASSIFIED_CATEGORY);
	});
});

/** #189: declaring a recurring payment, and deleting one. */
describe('/upcoming-bills — declared recurring payments (#189)', () => {
	beforeEach(async () => {
		submitted.length = 0;
		await page.viewport(1280, 900);
	});

	const declared = () =>
		buildData({
			rows: [buildRow({ scheduledId: 'sched-0001', label: 'Loyer', occurrenceCount: 0 })]
		});

	it('opens the declaration form from the header, posting the five fields to ?/createSchedule', async () => {
		await render(Page, { data: buildData() });
		expect(document.querySelector('form[action="?/createSchedule"]')).toBeNull();

		await userEvent.click(page.getByRole('button', { name: 'Ajouter un paiement récurrent' }));

		const form = document.querySelector('form[action="?/createSchedule"]');
		expect(form).toBeTruthy();
		const names = [...form!.querySelectorAll('[name]')].map((field) => field.getAttribute('name'));
		expect(new Set(names)).toEqual(
			new Set(['label', 'amount', 'direction', 'cadence', 'firstDate'])
		);
	});

	it('reopens the form with the server’s reason when a declaration was refused', async () => {
		await render(Page, {
			data: buildData(),
			form: { scheduleError: 'Saisissez un montant supérieur à zéro.' }
		});
		const form = document.querySelector('form[action="?/createSchedule"]');
		expect(form?.textContent).toContain('Saisissez un montant supérieur à zéro.');
	});

	it('announces a declaration once it is stored', async () => {
		const { container } = await render(Page, {
			data: buildData(),
			form: { scheduleCreated: true }
		});
		expect(container.textContent).toContain('Paiement récurrent ajouté.');
	});

	it('marks a declared row as added by the member, never as a detected confidence', async () => {
		const { container } = await render(Page, { data: declared() });
		const row = container.querySelector('[role="listitem"]');
		expect(row?.textContent).toContain('Ajouté par vous');
		expect(row?.textContent).not.toContain('Confirmé');
	});

	it('offers Delete instead of Stop detecting on a declared row, posting its id to ?/deleteSchedule', async () => {
		const { container } = await render(Page, { data: declared() });
		await userEvent.click(page.getByRole('button', { name: 'Actions pour Loyer' }));
		await expect
			.element(page.getByRole('menuitem', { name: 'Ne plus détecter ce flux' }))
			.not.toBeInTheDocument();
		await userEvent.click(page.getByRole('menuitem', { name: 'Supprimer ce paiement récurrent' }));

		expect(container.textContent).toContain('Supprimer « Loyer » ?');
		expect(outcomes(container)).toEqual([
			['Échéances à venir', 'Supprimées'],
			['Transactions', 'Conservées']
		]);
		const confirm = [...container.querySelectorAll('button')].find(
			(candidate) => candidate.textContent?.trim() === 'Supprimer'
		) as HTMLButtonElement;
		expect(confirm.className).toContain('bg-rose-600');
		expect(confirm.form?.getAttribute('action')).toBe('?/deleteSchedule');
		expect(confirm.form?.querySelector('input[name="scheduledId"]')?.getAttribute('value')).toBe(
			'sched-0001'
		);
	});

	// A bill action is anchored on transactions, and a declaration nothing has paid yet has none:
	// the server refuses it (400), so the page offers only what can work (#189 review).
	it('offers only Delete on a declaration no payment has settled yet', async () => {
		const unlinked = buildRow({
			scheduledId: 'sched-0001',
			label: 'Loyer',
			occurrenceCount: 0,
			actionPayload: { ...buildRow().actionPayload, anchorTransactionIds: '[]' }
		});
		await render(Page, { data: buildData({ rows: [unlinked] }) });
		expect(document.querySelector('form[action="?/markPaid"]')).toBeNull();
		// Critique 2026-12-03: a one-item menu hides the only action behind a second tap, so Delete
		// takes the inline slot and the menu goes.
		expect(document.querySelector('[aria-label="Actions pour Loyer"]')).toBeNull();
		const remove = page.getByRole('button', { name: 'Supprimer ce paiement récurrent' });
		// Walk 2026-12-03: the full sentence wrapped to two lines in the 180px action slot.
		expect(remove.element().querySelector('[aria-hidden="true"]')?.textContent?.trim()).toBe(
			'Supprimer'
		);
		await userEvent.click(remove);
		await expect.element(page.getByRole('dialog')).toBeInTheDocument();
	});

	// Critique 2026-12-03: « Prélèvement » claims a payment method the member never declared.
	it('claims no payment method for a declaration', async () => {
		const { container } = await render(Page, {
			data: buildData({ rows: [buildRow({ scheduledId: 'sched-0001', label: 'Loyer' })] })
		});
		const row = container.querySelector('[role="listitem"]');
		expect(row?.textContent).toContain('Ajouté par vous');
		expect(row?.textContent).not.toContain('Prélèvement');
	});

	// Walk 2026-12-03: a declaration no payment has settled has no category, and the subtitle
	// ended on a bare separator at both widths.
	it('ends no subtitle on a separator when the row has no category yet', async () => {
		const { container } = await render(Page, {
			data: buildData({ rows: [buildRow({ scheduledId: 'sched-0001', category: '' })] })
		});
		const texts = [...container.querySelectorAll('[role="listitem"] span, [role="listitem"] p')]
			.map((node) => node.textContent?.replace(/\s+/g, ' ').trim() ?? '')
			.filter((text) => text.length > 0);
		expect(texts.filter((text) => /·$/.test(text))).toEqual([]);
	});

	it('announces a deletion once it is done', async () => {
		const { container } = await render(Page, {
			data: buildData(),
			form: { scheduleDeleted: true }
		});
		expect(container.textContent).toContain('Paiement récurrent supprimé.');
	});
});

// #1295 Upcoming bills P2: « Upcoming » on every row under the « Upcoming » heading, and
// « Confirmed » on every row that is simply expected. A badge marks the exception: late,
// settled, uncertain, likely.
describe('/upcoming-bills — badges mark the exception (#1295)', () => {
	beforeEach(async () => {
		await page.viewport(390, 844);
	});

	const seen = (text: string) =>
		page
			.getByText(text, { exact: true })
			.elements()
			.filter((el) => el.checkVisibility()).length;

	it('gives an expected, confirmed row no status badge and no tier badge', async () => {
		await render(Page, {
			data: buildData({ rows: [buildRow({ dateIso: '2026-08-05' })] }),
			form: null
		});

		await expect.poll(() => seen('Netflix')).toBeGreaterThan(0);
		expect(seen('Confirmé')).toBe(0);
	});

	it('badges an uncertain row, and says a late one in words', async () => {
		await render(Page, {
			data: buildData({
				rows: [
					buildRow({ dateIso: '2026-08-05', tier: 'uncertain', occurrenceCount: 2 }),
					buildRow({
						rowKey: 'expense:rent:2026-07-28:0',
						label: 'Rent',
						dateIso: '2026-07-28',
						status: 'overdue',
						daysLate: 3
					})
				]
			}),
			form: null
		});

		await expect.poll(() => seen(m.bills_tier_uncertain())).toBeGreaterThan(0);
		// A late row says it in words, under its heading; « Confirmed » is the expected case there too.
		expect(seen('28 juil. · 3 j de retard · Abonnements')).toBe(1);
		expect(seen('Confirmé')).toBe(0);
	});

	it('reads the row line as one sentence, a space on each side of every dot', async () => {
		await render(Page, {
			data: buildData({ rows: [buildRow({ dateIso: '2026-08-05' })] }),
			form: null
		});

		await expect.poll(() => seen('5 août · dans 5 jours · Abonnements')).toBe(1);
	});

	it('keeps every amount on the same right edge, badged or not', async () => {
		await render(Page, {
			data: buildData({
				rows: [
					buildRow({ dateIso: '2026-08-05' }),
					buildRow({
						rowKey: 'expense:gym:2026-08-06:0',
						label: 'Gym',
						dateIso: '2026-08-06',
						tier: 'uncertain',
						occurrenceCount: 2
					})
				]
			}),
			form: null
		});

		const amounts = page
			.getByText(/−13,49/)
			.elements()
			.filter((el) => el.checkVisibility());
		expect(amounts).toHaveLength(2);
		const [first, second] = amounts.map((el) => el.getBoundingClientRect().right);
		expect(first).toBe(second);
	});
});

// Owner 2026-12-05: the header wrapped by text length, so the add button sat beside the title in
// English and under it in French. A flex-wrap row decides by the words; a breakpoint decides by
// the screen. Separates the wrapping row (direction `row` at 390) from the stacked header.
describe('/upcoming-bills — the header stacks by width, not by language (#1295)', () => {
	it('puts the add button under the title at 390, whatever the words', async () => {
		await page.viewport(390, 844);
		const { container } = await render(Page, { data: buildData() });
		const header = (container as HTMLElement).querySelector('header')!;
		expect(getComputedStyle(header).flexDirection).toBe('column');
	});
});

// Owner 2026-12-05 (#1295): one rule for every header's actions at 390, read by the shared helper.
describe('header actions at 390 (#1295)', () => {
	it('draws every action as a 44 px button, full row or half, the primary first', async () => {
		await page.viewport(390, 844);
		await render(Page, { data: buildData() });
		expectHeaderActionsAt390();
	});
});

describe('/upcoming-bills yearly payments (#1807)', () => {
	const proposals = [
		{ key: 'assurauto', label: 'Assurauto', amountCents: 46_000, nextDate: '2027-01-12' },
		{ key: 'club voile', label: 'Club Voile', amountCents: 9_000, nextDate: '2027-03-01' }
	];
	const planned = [{ id: 'y1', label: 'Assurauto', amountCents: 46_000, nextDate: '2027-01-12' }];
	const withYearly = (yearly: Partial<NonNullable<PageData['yearly']>> = {}): PageData => ({
		...buildData(),
		yearly: { proposals, planned: [], setAsideCents: 0, ...yearly }
	});
	const review = () => page.getByRole('button', { name: m.bills_yearly_review() });
	const eur = (cents: number) => formatCents(cents, 'fr', { currency: 'EUR', exponent: 2 });
	const checkbox = (name: RegExp) => page.getByRole('checkbox', { name });

	beforeEach(async () => {
		submitted.length = 0;
		await page.viewport(390, 844);
	});

	it('shows nothing without a proposal or a declared yearly expense', async () => {
		const { container } = await render(Page, { data: withYearly({ proposals: [] }) });
		expect(container.querySelector('[data-testid^="yearly-"]')).toBeNull();
	});

	it('opens with every proposal kept, and the button follows what is left', async () => {
		await render(Page, { data: withYearly() });
		await expect.element(page.getByText(m.bills_yearly_found_many({ count: 2 }))).toBeVisible();
		await review().click();
		await expect.element(checkbox(/Assurauto/)).toBeChecked();
		await expect
			.element(page.getByRole('button', { name: m.bills_yearly_submit({ count: 2 }) }))
			.toBeVisible();

		await page.getByText('Assurauto').click();
		await page.getByText('Club Voile').click();
		await expect
			.element(page.getByRole('button', { name: m.bills_yearly_submit_none() }))
			.toBeVisible();
	});

	it('posts what was shown and what was kept, by name only', async () => {
		await render(Page, { data: withYearly() });
		await review().click();
		await page.getByText('Club Voile').click();
		const form = document.querySelector<HTMLFormElement>('form[action="?/answerYearly"]')!;
		expect([...new FormData(form)]).toEqual([
			['shown', 'assurauto'],
			['kept', 'assurauto'],
			['shown', 'club voile']
		]);
	});

	it('closes on a stored answer and moves the focus to the list', async () => {
		const { rerender } = await render(Page, { data: withYearly() });
		await review().click();
		await runSubmit('?/answerYearly', async () => {
			await rerender({
				data: withYearly({ proposals: [], planned, setAsideCents: 3_834 }),
				form: { yearlyAnswer: { added: 1, refused: 1 } } as never
			});
		});
		await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
		expect(document.activeElement?.id).toBe('bills-list');
		await expect
			.element(page.getByText(m.bills_yearly_added({ amount: eur(3_834) })))
			.toBeVisible();
	});

	it('keeps the dialog open on a refusal, with the reason in it, and forgets it next time', async () => {
		const { rerender } = await render(Page, { data: withYearly() });
		await review().click();
		const callback = submitFunctionFor('?/answerYearly')({} as Parameters<SubmitFunction>[0]);
		await (callback as (input: unknown) => Promise<void>)({
			result: { type: 'failure', status: 400 },
			update: () =>
				rerender({ data: withYearly(), form: { yearlyError: 'Limit reached' } as never })
		});
		await expect.element(page.getByRole('dialog').getByText('Limit reached')).toBeVisible();

		await userEvent.keyboard('{Escape}');
		await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
		await review().click();
		await expect.element(page.getByRole('dialog')).toBeVisible();
		await expect.element(page.getByText('Limit reached')).not.toBeInTheDocument();
	});

	it('says what the declared ones cost a month, and lists them when opened', async () => {
		await render(Page, { data: withYearly({ proposals: [], planned, setAsideCents: 3_834 }) });
		const section = page.getByTestId('yearly-planned');
		await expect
			.element(section.getByText(m.bills_yearly_per_month({ amount: eur(3_834) })))
			.toBeVisible();
		await expect.element(section.getByText('Assurauto')).not.toBeInTheDocument();
		await section.getByRole('button', { expanded: false }).click();
		await expect.element(section.getByText('Assurauto')).toBeVisible();
		await expect.element(section.getByText(eur(46_000))).toBeVisible();
	});
});

describe('/upcoming-bills with nothing left this month (#1990)', () => {
	const next = () => page.getByRole('link', { name: m.bills_see_month({ month: 'août 2026' }) });
	const paid = buildRow({ status: 'settled', settledKind: 'transaction' as never });

	it.each([
		['everything is paid', { remainingExpenseCents: 0, rows: [paid] }],
		['the month holds nothing', { remainingExpenseCents: 0, rows: [] }]
	])('names the next month when %s', async (_, view) => {
		await render(Page, { data: buildData(view) });
		await expect.element(next()).toHaveAttribute('href', '/upcoming-bills?month=2026-08');
	});

	// Owner 2027-01-01: as a line of its own under the card, it looked like a stain.
	it('names it in the card, where the next bill stands, the whole figure to touch', async () => {
		await page.viewport(390, 844);
		await render(Page, { data: buildData({ remainingExpenseCents: 0, rows: [paid] }) });
		const link = next().element();
		expect(link.closest('[data-hero]')).not.toBeNull();
		const box = link.closest('div')!.getBoundingClientRect();
		expect(box.height).toBeGreaterThanOrEqual(44);
		expect(document.elementFromPoint(box.left + 4, box.top + 4)?.closest('a')).toBe(link);
	});

	it.each([
		['something is left to pay', {}],
		['another month is open', { isCurrentMonth: false, isFutureMonth: true, rows: [] }]
	])('says nothing when %s', async (_, view) => {
		await render(Page, { data: buildData(view) });
		expect(next().elements()).toHaveLength(0);
	});
});
