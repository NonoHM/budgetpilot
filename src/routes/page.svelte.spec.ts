import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page, userEvent } from 'vitest/browser';
import './layout.css';
import * as m from '$lib/paraglide/messages';
import { formatCents } from '$lib/domain/budget';
import { dashboardBlocks, type DashboardLayout } from '$lib/domain/dashboardLayout';
import { formatShortDate } from '$lib/domain/dateFormat';
import type { Transaction } from '$lib/domain/transaction';
import { getLocale } from '$lib/paraglide/runtime';
import Page from './+page.svelte';
import type { ActionData, PageData } from './$types';

/** Same rule SplitBadge's own `detail` uses, called rather than retyped — `formatCents` puts a
 *  narrow no-break space before "€", which a hand-typed literal gets silently wrong. */
function detailOf(parts: { category: string; amountCents: number }[]): string {
	return parts
		.map((part) => `${part.category} ${formatCents(Math.abs(part.amountCents))}`)
		.join(', ');
}

/**
 * Task 3 (B5a), fix round 1: `dashboard-mode.spec.ts` originally asserted this gate by reading
 * `+page.svelte` off disk and matching a literal `{#if ...}` substring — a change-detector that
 * would stay green with a correct-looking string and a broken runtime, and go red on a harmless
 * rename with no behavioural regression at all. This file replaces that assertion with a real
 * render, following the precedent in `budgets/page.svelte.spec.ts`,
 * `net-worth/page.svelte.spec.ts` and `upcoming-bills/page.svelte.spec.ts`.
 *
 * `hasDashboardData` (see `+page.svelte`) keys on the CURRENT PERIOD's transactions/budgets/goals.
 * `showDashboardBody` widens that with `data.upcomingBills.hasStreams`, which is computed over the
 * detector's own 12-month window and is therefore independent of the period — a user with
 * detected recurring streams but no activity this period must still see the upcoming-bills widget,
 * not the dashboard's onboarding empty state.
 */

const TODAY_ISO = '2026-07-31';

const EMPTY_SUMMARY: PageData['summary'] = {
	month: '2026-07',
	incomeCents: 0,
	expenseCents: 0,
	balanceCents: 0,
	categorySummaries: []
};

const EMPTY_NATURE_ANALYSIS: PageData['natureAnalysis'] = {
	incomeCents: 0,
	spendingCents: 0,
	investmentCents: 0,
	transferCents: 0,
	refundCents: 0,
	feeCents: 0,
	uncategorizedCents: 0
};

const EMPTY_FORECAST: PageData['cashFlowForecast'] = {
	hasBalanceAnchor: false,
	days: [],
	todayIndex: 0,
	emptyState: 'none-detected'
};

/** A genuinely empty account: no transaction has ever existed, so the onboarding copy is true. */
const EMPTY_ACCOUNT_SPAN: PageData['accountSpan'] = {
	count: 0,
	firstDate: null,
	lastDate: null
};

/**
 * Typed factory rather than an object literal per test: TypeScript narrows a literal's array
 * fields precisely, so a spec that later relies on a wider type only fails `npm run check`, not
 * `vitest`. See CLAUDE.md, "a green vitest says nothing about types".
 */
function buildData(
	overrides: {
		transactions?: Transaction[];
		budgets?: PageData['budgets'];
		savingsGoals?: PageData['savingsGoals'];
		upcomingBillsHasStreams?: boolean;
		/** See `PageData['upcomingBills']['emptyState']`. Only 'all-stale' widens `showDashboardBody`
		 *  on its own; left `null` by default like the ordinary populated case. */
		upcomingBillsEmptyState?: PageData['upcomingBills']['emptyState'];
		cashFlowForecast?: PageData['cashFlowForecast'];
		/** Account-level, period-independent (see `readAccountTransactionSpan`). Defaults to the
		 *  EMPTY account, so every test written before this field existed keeps asserting exactly the
		 *  state it always asserted: the first-run onboarding copy. */
		accountSpan?: PageData['accountSpan'];
		/** Only the custom period renders the two date fields, so a test about them has to ask for
		 *  it. Every other test keeps the 'this-month' default it was written against. */
		period?: PageData['period'];
		transfersLeftOutCount?: number;
		dashboardLayout?: PageData['dashboardLayout'];
		overdueCount?: number;
	} = {}
): PageData {
	const {
		transactions = [],
		budgets = [],
		savingsGoals = [],
		upcomingBillsHasStreams = false,
		upcomingBillsEmptyState = null,
		cashFlowForecast = EMPTY_FORECAST,
		accountSpan = EMPTY_ACCOUNT_SPAN,
		transfersLeftOutCount = 0,
		dashboardLayout = dashboardBlocks.stored(null),
		overdueCount = 0,
		period = {
			key: 'this-month',
			label: 'juillet 2026',
			from: new Date('2026-07-01T00:00:00.000Z'),
			to: new Date('2026-08-01T00:00:00.000Z'),
			fromDate: '2026-07-01',
			toDate: '2026-08-01',
			budgetMonth: '2026-07'
		} as PageData['period']
	} = overrides;

	return {
		todayIso: '2026-06-17',
		user: { email: 'user@example.com', role: 'USER' } as PageData['user'],
		baseDenomination: { currency: 'EUR', exponent: 2 },
		manualEntryCurrency: 'EUR',
		categoryOptions: [],
		month: '2026-07',
		period,
		budgetSummaryAvailable: true,
		transactionCount: transactions.length,
		budgets,
		summary: EMPTY_SUMMARY,
		natureAnalysis: EMPTY_NATURE_ANALYSIS,
		transfersLeftOutCount,
		recentTransactions: transactions
			.slice(0, 10)
			.map((transaction) => ({ ...transaction, splitIndicator: null, linkedAccount: null })),
		todos: [],
		dashboardLayout,
		savingsGoals,
		savingsGoalsOverflowCount: 0,
		cashFlowForecast,
		upcomingBills: {
			rows: [],
			daysAhead: 30 as const,
			overdueCount,
			remainingExpenseCents: 0,
			hasStreams: upcomingBillsHasStreams,
			emptyState: upcomingBillsEmptyState,
			todayIso: TODAY_ISO
		},
		accountSpan,
		converted: { count: 0, currencies: [] },
		leftOut: { count: 0, currencies: [] }
	} as PageData;
}

describe('/ dashboard — upcoming-bills widget vs the onboarding gate (Task 3, B5a)', () => {
	it('renders the widget when the period has no data but a stream was detected', async () => {
		const screen = await render(Page, {
			data: buildData({ upcomingBillsHasStreams: true }),
			form: null as ActionData
		});

		// The widget's own heading — only `UpcomingBillsCard` renders this string.
		await expect.element(screen.getByText('Échéances à venir')).toBeInTheDocument();
		// And the onboarding empty state must NOT also be showing (no two empty states stacked).
		expect(screen.container.textContent).not.toContain('Importez votre premier relevé');
	});

	it('shows the onboarding empty state, not the widget, when neither the period nor the detector has anything', async () => {
		const screen = await render(Page, {
			data: buildData({ upcomingBillsHasStreams: false }),
			form: null as ActionData
		});

		expect(screen.container.textContent).not.toContain('Échéances à venir');
		await expect.element(screen.getByText('Importez votre premier relevé')).toBeInTheDocument();
	});

	/**
	 * The gate above widened the BODY, which also removed the onboarding `EmptyState` — and that
	 * panel carried the dashboard's only "/import" call to action. The header's Import button was
	 * left on `hasDashboardData`, so this exact state (streams, no current-period activity) had the
	 * widget, the full two-column body, and no way to import from the dashboard at all. The top nav
	 * goes to `/imports`, the history page, not `/import`.
	 */
	it('keeps an import entry point reachable when only a detected stream opens the body', async () => {
		const screen = await render(Page, {
			data: buildData({ upcomingBillsHasStreams: true }),
			form: null as ActionData
		});

		const importLink = screen.container.querySelector('a[href="/import"]');
		expect(importLink).not.toBeNull();
	});

	/**
	 * Task 2026-08-02, follow-up to #97: `hasStreams` now excludes stale streams (so the widget can
	 * tell "no flow ever detected" apart from "en veille"), which on its own would have narrowed
	 * this gate for a user whose only detected stream went stale — reopening the exact regression
	 * the comment above this gate documents. `emptyState === 'all-stale'` restores the original
	 * "any stream ever detected, live or stale" reach.
	 */
	it('still widens the body for a period with no activity when the only detected stream is stale', async () => {
		expect.assertions(2);
		const screen = await render(Page, {
			data: buildData({ upcomingBillsHasStreams: false, upcomingBillsEmptyState: 'all-stale' }),
			form: null as ActionData
		});

		await expect.element(screen.getByText(m.dashboard_upcoming_title())).toBeInTheDocument();
		expect(screen.container.textContent).not.toContain(m.dashboard_empty_heading());
	});

	/**
	 * Fix round 1, IMPORTANT #1: the widget's own all-stale copy is deliberately distinct from the
	 * forecast card's (`m.dashboard_forecast_stale_title()`), because a user whose only stream is a
	 * cancelled but reliable-confirmed subscription reaches `emptyState: 'all-stale'` on BOTH
	 * surfaces at once, and the two cards are adjacent siblings on this same page — reusing one
	 * title would stack two empty cards reading the same thing. Pinned here rather than left to two
	 * separate specs staying accidentally in sync, since neither surface's own test can see the
	 * other's copy.
	 */
	it('renders two distinct all-stale empty cards, never the same title twice', async () => {
		expect.assertions(3);
		const screen = await render(Page, {
			data: buildData({
				upcomingBillsHasStreams: false,
				upcomingBillsEmptyState: 'all-stale',
				cashFlowForecast: { ...EMPTY_FORECAST, emptyState: 'all-stale' }
			}),
			form: null as ActionData
		});

		await expect.element(screen.getByText(m.dashboard_upcoming_stale_title())).toBeInTheDocument();
		await expect.element(screen.getByText(m.dashboard_forecast_stale_title())).toBeInTheDocument();
		expect(m.dashboard_upcoming_stale_title()).not.toBe(m.dashboard_forecast_stale_title());
	});

	it('opens a recent transaction from its row', async () => {
		const screen = await render(Page, {
			data: buildData({
				transactions: [
					{
						id: 't1',
						date: '2026-07-15',
						label: 'KINO NOVA',
						amountCents: -1_250,
						category: 'Loisirs',
						source: 'manual'
					}
				],
				upcomingBillsHasStreams: true
			}),
			form: null as ActionData
		});
		const link = screen.getByRole('link', { name: 'KINO NOVA' });
		await expect.element(link).toHaveAttribute('href', '/transactions?selected=t1');
		// The whole row answers, the amount included.
		const amount = screen.getByText(/12,50/).first().element().getBoundingClientRect();
		const hit = document.elementFromPoint(amount.x + 2, amount.y + amount.height / 2);
		expect(hit?.closest('a')).toBe(link.element());
	});

	it('still renders the widget in the ordinary populated case', async () => {
		const screen = await render(Page, {
			data: buildData({
				transactions: [
					{
						id: 't1',
						date: '2026-07-15',
						label: 'Salaire',
						amountCents: 250_000,
						category: 'Revenus',
						source: 'manual'
					}
				],
				upcomingBillsHasStreams: true
			}),
			form: null as ActionData
		});

		await expect.element(screen.getByText('Échéances à venir')).toBeInTheDocument();
		expect(screen.container.textContent).not.toContain('Importez votre premier relevé');
	});
});

/**
 * Wave 2, finding A7. Every flag feeding `showDashboardBody` is period-scoped or lookback-scoped,
 * so before `accountSpan` the page could not tell "this account has never had data" from "this
 * account has data, just not in the period you are looking at" — and rendered the first-run
 * onboarding copy over both. A tester with 56 transactions freshly imported read it and concluded
 * the import had failed.
 *
 * The three states below are the whole fix. The first-run state is asserted UNCHANGED on purpose:
 * the new condition narrows the onboarding branch rather than replacing it, so a red here means
 * the branch went the wrong way round.
 */
describe('/ dashboard — empty state keys on the ACCOUNT, not the period (A7)', () => {
	const SPAN_SAME_YEAR: PageData['accountSpan'] = {
		count: 56,
		firstDate: '2026-03-03',
		lastDate: '2026-04-27'
	};

	it('shows the period-mismatch state, not the first-run copy, when the account has data elsewhere', async () => {
		expect.assertions(2);
		const screen = await render(Page, {
			data: buildData({ accountSpan: SPAN_SAME_YEAR }),
			form: null as ActionData
		});

		await expect.element(screen.getByText(m.dashboard_other_period_heading())).toBeInTheDocument();
		expect(screen.container.textContent).not.toContain(m.dashboard_empty_heading());
	});

	it('leaves the first-run copy exactly as it was on an account that has never had data', async () => {
		expect.assertions(2);
		const screen = await render(Page, { data: buildData(), form: null as ActionData });

		await expect.element(screen.getByText(m.dashboard_empty_heading())).toBeInTheDocument();
		expect(screen.container.textContent).not.toContain(m.dashboard_other_period_heading());
	});

	it('folds the period figures on an account that has never had data, so the import action leads (#1423)', async () => {
		const screen = await render(Page, { data: buildData(), form: null as ActionData });

		await expect.element(screen.getByText(m.dashboard_empty_heading())).toBeInTheDocument();
		expect(screen.getByText(m.reports_kpi_income(), { exact: true }).elements()).toHaveLength(0);
	});

	it('keeps the period figures once the dashboard body shows', async () => {
		const screen = await render(Page, {
			data: buildData({ upcomingBillsHasStreams: true }),
			form: null as ActionData
		});

		await expect
			.element(screen.getByText(m.reports_kpi_income(), { exact: true }))
			.toBeInTheDocument();
	});

	it('shows neither empty state once the period itself has data', async () => {
		expect.assertions(2);
		const screen = await render(Page, {
			data: buildData({
				accountSpan: SPAN_SAME_YEAR,
				transactions: [
					{
						id: 't1',
						date: '2026-07-15',
						label: 'Salaire',
						amountCents: 250_000,
						category: 'Revenus',
						source: 'manual'
					}
				]
			}),
			form: null as ActionData
		});

		expect(screen.container.textContent).not.toContain(m.dashboard_other_period_heading());
		expect(screen.container.textContent).not.toContain(m.dashboard_empty_heading());
	});

	/**
	 * The acceptance criterion this wave was given: a sentence saying "your data covers another
	 * period" without saying WHICH is the same silence one layer down. The oracle calls the
	 * production formatter rather than retyping "3 mars" — a hand-typed literal would assert this
	 * spec's idea of French date formatting, not the app's, and would rot the moment the year rule
	 * changed. The two sides still come from different places: the component renders whatever it
	 * pulled off `accountSpan`, and this side formats the fixture's known dates.
	 */
	it('names the real range rather than a placeholder', async () => {
		expect.assertions(3);
		const screen = await render(Page, {
			data: buildData({ accountSpan: SPAN_SAME_YEAR }),
			form: null as ActionData
		});

		const locale = getLocale();
		const text = screen.container.textContent ?? '';
		expect(text).toContain(formatShortDate(SPAN_SAME_YEAR.firstDate!, locale));
		expect(text).toContain(formatShortDate(SPAN_SAME_YEAR.lastDate!, locale));
		// The raw ISO must never reach the screen — that is what "forgot to format" looks like.
		expect(text).not.toContain('2026-03-03');
	});

	/**
	 * The count is carried rather than dropped because the state exists to refute "the import
	 * failed", and 56 refutes that where a date range does not. Asserted as an absolute figure
	 * beside the emptiness assertions above, per CLAUDE.md.
	 */
	it('states how many transactions are on record', async () => {
		expect.assertions(1);
		const screen = await render(Page, {
			data: buildData({ accountSpan: SPAN_SAME_YEAR }),
			form: null as ActionData
		});

		expect(screen.container.textContent).toContain('56');
	});

	it('uses the singular description for an account holding exactly one transaction', async () => {
		expect.assertions(2);
		const screen = await render(Page, {
			data: buildData({
				accountSpan: { count: 1, firstDate: '2026-03-03', lastDate: '2026-03-03' }
			}),
			form: null as ActionData
		});

		const locale = getLocale();
		const args = {
			count: 1,
			from: formatShortDate('2026-03-03', locale),
			to: formatShortDate('2026-03-03', locale)
		};
		await expect
			.element(screen.getByText(m.dashboard_other_period_description_one(args)))
			.toBeInTheDocument();
		// And the plural form is genuinely absent, not merely also present.
		expect(screen.container.textContent).not.toContain(
			m.dashboard_other_period_description_many(args)
		);
	});

	/**
	 * A span crossing a year boundary must name at least one year, or "du 3 déc. au 12 janv." is
	 * ambiguous and arguably false. `formatShortDate` decides the year per date against the CURRENT
	 * year, which makes the ambiguous form unreachable: two dates that both omit the year are both
	 * in the current year and cannot span a boundary. Asserted with a bare four-digit-year regex
	 * rather than by calling the formatter again, so this stays a real cross-check on the rendered
	 * sentence instead of an identity.
	 */
	it('names a year when the span crosses a year boundary', async () => {
		expect.assertions(2);
		const screen = await render(Page, {
			data: buildData({
				accountSpan: { count: 120, firstDate: '2025-12-03', lastDate: '2026-01-12' }
			}),
			form: null as ActionData
		});

		// Scoped to the description paragraph, never the whole container: the period selector and
		// the page heading both print "2026" on their own, so a container-wide regex would pass
		// whatever the description said. Calibrated by breaking it — see the boundary probe.
		const description = Array.from(screen.container.querySelectorAll('p'))
			.map((paragraph) => paragraph.textContent ?? '')
			.find((text) => text.includes('120'));
		expect(description).toBeDefined();
		expect(description).toMatch(/\b20\d{2}\b/);
	});

	it('offers the way out and keeps an import entry point reachable', async () => {
		expect.assertions(2);
		const screen = await render(Page, {
			data: buildData({ accountSpan: SPAN_SAME_YEAR }),
			form: null as ActionData
		});

		// `all-time` is an existing `parseDateRange` key and an existing option in the period
		// selector above — the way out is the period the user could already have picked by hand.
		expect(screen.container.querySelector('a[href="/?period=all-time"]')).not.toBeNull();
		expect(screen.container.querySelector('a[href="/import"]')).not.toBeNull();
	});
});

/**
 * Task 2 of the detection-window-upper-bound chantier: `emptyState` distinguishes "nothing
 * detected yet" from "detected streams have all gone stale", so the forecast card must render a
 * different EmptyState for each rather than collapsing both into one sentence. Asserted against
 * the Paraglide message, never a hardcoded French literal (CLAUDE.md).
 */
describe('/ dashboard recent transactions — split indicator (PR6)', () => {
	// #1226: a linked leg left out of the Expenses tile still lists here, so it carries the same
	// badge as /transactions. Separates a row with a partner account from one without.
	it('badges a linked transfer leg with its partner account, and only that row', async () => {
		expect.assertions(2);

		const data = buildData({
			transactions: [
				{
					id: 'out',
					date: '2026-07-10',
					label: 'VIR SEPA LIVRET A',
					amountCents: -50_000,
					type: 'expense',
					category: 'Divers',
					source: 'csv'
				},
				{
					id: 'groceries',
					date: '2026-07-05',
					label: 'CB SUPERMARCHE',
					amountCents: -4_000,
					type: 'expense',
					category: 'Divers',
					source: 'csv'
				}
			]
		});
		data.recentTransactions = [
			{ ...data.recentTransactions[0], linkedAccount: 'Livret A' },
			data.recentTransactions[1]
		];

		const screen = await render(Page, { data, form: null as ActionData });

		const badges = screen.getByText(m.transfer_pairs_badge({ account: 'Livret A' }), {
			exact: true
		});
		await expect.element(badges).toHaveTextContent('Lié à Livret A');
		expect(badges.elements()).toHaveLength(1);
	});

	it("shows an INTERACTIVE répartition badge without moving the row's parent category/amount", async () => {
		expect.assertions(3);

		const data = buildData({
			transactions: [
				{
					id: 'carrefour',
					date: '2026-07-05',
					label: 'Carrefour Market',
					amountCents: -8_000,
					type: 'expense',
					category: 'Alimentation',
					source: 'csv'
				}
			]
		});
		data.recentTransactions = [
			{
				...data.recentTransactions[0],
				splitIndicator: {
					dominantCategory: 'Alimentation',
					dominantNature: 'spending',
					otherCategoryCount: 1,
					partCount: 2,
					parts: [
						{ category: 'Maison', amountCents: -2_000 },
						{ category: 'Alimentation', amountCents: -6_000 }
					]
				}
			}
		];

		const screen = await render(Page, { data, form: null as ActionData });

		// The row still shows the PARENT's own category and amount (OD-3) — the badge only flags
		// the répartition, it never re-ranks or relabels the row from its parts.
		await expect.element(screen.getByText(/Carrefour Market/)).toBeInTheDocument();
		expect(screen.container.textContent).toContain('80,00');
		// Interactive here: `cardBase` carries no `overflow-hidden`, unlike /reports' desktop table.
		expect(
			screen
				.getByRole('button', {
					name: m.splits_row_badge_others_detail({
						count: 2,
						detail: detailOf([
							{ category: 'Maison', amountCents: -2_000 },
							{ category: 'Alimentation', amountCents: -6_000 }
						])
					})
				})
				.elements()
		).toHaveLength(1);
	});
});

describe('/ dashboard forecast card — split empty-state copy (Task 2)', () => {
	it("renders the 'nothing detected yet' copy when emptyState is 'none-detected'", async () => {
		const screen = await render(Page, {
			data: buildData({
				upcomingBillsHasStreams: true,
				cashFlowForecast: { ...EMPTY_FORECAST, emptyState: 'none-detected' }
			}),
			form: null as ActionData
		});

		await expect.element(screen.getByText(m.dashboard_forecast_empty_title())).toBeInTheDocument();
		expect(screen.container.textContent).not.toContain(m.dashboard_forecast_stale_title());
		// The chart only renders on the populated branch (emptyState === null) — its own caption,
		// carried both as the SVG's aria-label and the sr-only table's <caption>, must be absent here.
		expect(screen.container.textContent).not.toContain(m.forecast_chart_caption());
	});

	it("renders the 'gone stale' copy when emptyState is 'all-stale'", async () => {
		const screen = await render(Page, {
			data: buildData({
				upcomingBillsHasStreams: true,
				cashFlowForecast: { ...EMPTY_FORECAST, emptyState: 'all-stale' }
			}),
			form: null as ActionData
		});

		await expect.element(screen.getByText(m.dashboard_forecast_stale_title())).toBeInTheDocument();
		expect(screen.container.textContent).not.toContain(m.dashboard_forecast_empty_title());
		expect(screen.container.textContent).not.toContain(m.forecast_chart_caption());
	});

	/**
	 * #202, and this REPLACES a pair of tests that pinned the opposite.
	 *
	 * Both empty branches used to offer `/reports#annexe-recurrences`, and that anchor is
	 * frequently absent: /reports renders it behind `{#if report.recurringPayments.length > 0}`,
	 * and that list is the SELECTED PERIOD's expenses with a ">= 2 occurrences" gate — unrelated to
	 * the 12-month detector `emptyState` comes from. In `all-stale` the two are close to
	 * anti-correlated: a stale stream is by definition silent longer than one cycle, so it cannot
	 * reach the annexe's own gate. An empty state exists to say what to do when there is nothing to
	 * show; it offered exactly one action and that action did nothing.
	 *
	 * Giving the anchor a stable target was considered and REFUSED: the link would then resolve and
	 * land on an empty section, which moves a dead end rather than removing one. The copy stands on
	 * its own instead — the `none-detected` description already names the condition to reach, and
	 * the `all-stale` one now says the projection returns by itself.
	 */
	it("offers no dead anchor in the 'none-detected' branch", async () => {
		const screen = await render(Page, {
			data: buildData({
				upcomingBillsHasStreams: true,
				cashFlowForecast: { ...EMPTY_FORECAST, emptyState: 'none-detected' }
			}),
			form: null as ActionData
		});

		expect(screen.container.querySelector('a[href="/reports#annexe-recurrences"]')).toBeNull();
		// The control beside the emptiness assertion: the empty state itself must still be there,
		// or deleting the whole branch would pass the line above.
		expect(screen.container.textContent).toContain(m.dashboard_forecast_empty_title());
	});

	it("offers no dead anchor in the 'all-stale' branch either", async () => {
		const screen = await render(Page, {
			data: buildData({
				upcomingBillsHasStreams: true,
				cashFlowForecast: { ...EMPTY_FORECAST, emptyState: 'all-stale' }
			}),
			form: null as ActionData
		});

		expect(screen.container.querySelector('a[href="/reports#annexe-recurrences"]')).toBeNull();
		expect(screen.container.textContent).toContain(m.dashboard_forecast_stale_title());
	});

	/**
	 * Fix round 1, IMPORTANT #2: the populated branch now gates on `cashFlowForecast.emptyState
	 * === null`, the total discriminator, rather than a separately re-derived
	 * `flows.some(f => f.feedsProjection)` boolean that could silently diverge from it. This is the
	 * render path that coupling used to guard and is otherwise unexercised by the two tests above.
	 */
	it('renders the populated forecast (chart, not an empty state) when emptyState is null', async () => {
		const screen = await render(Page, {
			data: buildData({
				upcomingBillsHasStreams: true,
				cashFlowForecast: {
					hasBalanceAnchor: true,
					todayIndex: 0,
					days: [
						{ date: '2026-07-31', balanceCents: 100_000, events: [] },
						{ date: '2026-08-01', balanceCents: 98_601, events: [] }
					],
					emptyState: null
				}
			}),
			form: null as ActionData
		});

		// #1295: the headline is the balance the member will have, the change from today second.
		// Before, a red change led and read as an overdraft while the balance stayed positive.
		const balanceLine = m.dashboard_forecast_kpi_balance_label({
			date: formatShortDate('2026-08-01', getLocale())
		});
		const balance = formatCents(98_601, getLocale());
		const change = m.dashboard_forecast_change_from_today({
			amount: formatCents(-1_399, getLocale())
		});
		await expect.element(screen.getByText(change, { exact: true })).toBeInTheDocument();
		const text = screen.container.textContent ?? '';
		expect(text.indexOf(balanceLine)).toBeGreaterThan(-1);
		expect(text.indexOf(balance)).toBeGreaterThan(text.indexOf(balanceLine));
		expect(text.indexOf(change)).toBeGreaterThan(text.indexOf(balance));
		expect(screen.container.textContent).not.toContain(m.dashboard_forecast_empty_title());
		expect(screen.container.textContent).not.toContain(m.dashboard_forecast_stale_title());
	});
});

/** #1194: the end of the month as a range, or one figure and why. Tests run in `fr`. */
describe('/ forecast card: the end of the month as a range', () => {
	const forecast = (
		monthEndRange: PageData['cashFlowForecast']['monthEndRange']
	): PageData['cashFlowForecast'] => ({
		hasBalanceAnchor: true,
		todayIndex: 0,
		days: [
			{ date: '2026-07-30', balanceCents: 100_000, events: [] },
			{ date: '2026-07-31', balanceCents: 98_601, events: [] }
		],
		emptyState: null,
		monthEndRange
	});
	const show = (monthEndRange: PageData['cashFlowForecast']['monthEndRange']) =>
		render(Page, {
			data: buildData({ upcomingBillsHasStreams: true, cashFlowForecast: forecast(monthEndRange) }),
			form: null as ActionData
		});
	const plain = (text: string | null | undefined) => text?.replace(/\s/g, ' ');
	const headline = (container: Element) => {
		const label = m.dashboard_forecast_kpi_balance_label({
			date: formatShortDate('2026-07-31', getLocale())
		});
		const line = [...container.querySelectorAll('p')].find((p) => p.textContent === label);
		return line?.nextElementSibling?.querySelector('p');
	};

	it('leads with the last day of the range, and keeps the forecast on the line below', async () => {
		const { container } = await show({
			state: 'range',
			lowCents: [100_000, 70_050],
			highCents: [100_000, 112_000],
			months: 12
		});
		expect(plain(headline(container)?.textContent?.trim())).toBe('700 à 1 120 €');
		expect(plain(container.textContent)).toContain("Prévision 986,01 €, -13,99 € d'ici là");
		await expect
			.element(
				page.getByRole('button', {
					name: m.dashboard_forecast_range_info({ months: 12, times: 8 })
				})
			)
			.toBeInTheDocument();
		// The curve carries it too, for the eye and for a screen reader.
		expect(container.querySelector('[data-forecast-range]')).not.toBeNull();
		const cells = [...container.querySelectorAll('caption ~ tbody tr')].map((row) =>
			plain(row.querySelectorAll('td')[2]?.textContent)
		);
		expect(cells).toEqual(['', '700 à 1 120 €']);
	});

	it('draws a wide range whole, and says it on the last point', async () => {
		const { container } = await show({
			state: 'range',
			lowCents: [100_000, -300_000],
			highCents: [100_000, 400_000],
			months: 12
		});
		const band = container.querySelector<SVGPathElement>('[data-forecast-range]')!;
		const { y, height } = band.getBBox();
		expect(y).toBeGreaterThan(0);
		expect(y + height).toBeLessThan(band.ownerSVGElement!.viewBox.baseVal.height);

		const last = [...container.querySelectorAll<HTMLElement>('[data-mark]')].at(-1)!;
		const range = '-3 000 à 4 000 €';
		expect(plain(last.getAttribute('aria-label'))).toContain(range);
		const mentions = () => plain(container.textContent)!.split(range).length - 1;
		const before = mentions();
		last.focus();
		await expect.poll(mentions).toBe(before + 1);
	});

	it.each([
		[-20_000, -5_000, true],
		[-20_000, 5_000, false]
	])('is red only once all of it is below zero: %i to %i', async (low, high, red) => {
		const { container } = await show({
			state: 'range',
			lowCents: [100_000, low],
			highCents: [100_000, high],
			months: 6
		});
		expect(headline(container)?.classList.contains('text-negative')).toBe(red);
	});

	it.each([
		[{ state: 'too-many-movements' } as const, () => m.dashboard_forecast_range_too_many()],
		[{ state: 'too-few-months' } as const, () => m.dashboard_forecast_range_too_few({ months: 6 })],
		[
			{ state: 'balance-behind', since: '2026-07-02' } as const,
			() =>
				m.dashboard_forecast_range_balance_behind({
					date: formatShortDate('2026-07-02', getLocale())
				})
		],
		[
			{ state: 'movements-behind', since: '2026-07-02' } as const,
			() =>
				m.dashboard_forecast_range_movements_behind({
					date: formatShortDate('2026-07-02', getLocale())
				})
		]
	])('keeps one figure and says why: $state', async (range, why) => {
		const { container } = await show(range);
		expect(plain(headline(container)?.textContent?.trim())).toBe('986,01 €');
		await expect.element(page.getByRole('button', { name: why() })).toBeInTheDocument();
		expect(container.querySelector('[data-forecast-range]')).toBeNull();
	});

	it('says nothing more when there is nothing to say', async () => {
		const { container } = await show(null);
		expect(plain(headline(container)?.textContent?.trim())).toBe('986,01 €');
		const title = [...container.querySelectorAll('h2')].find(
			(h2) => h2.textContent?.trim() === m.dashboard_forecast_title()
		);
		expect(title?.parentElement?.children).toHaveLength(1);
	});
});

/**
 * The manual-add modal is the app's only hand-entry path and the first thing a new user touches.
 * Its category field used to install an unreportable native `required` constraint that aborted the
 * submit with nothing on screen (see `Combobox.svelte.spec.ts`); the refusal now comes from the
 * server, which is the only side that is authoritative about it.
 *
 * A refusal a screen-reader user cannot perceive is the same defect one layer up, so the message
 * has to be announced rather than merely rendered. `AlertBanner variant="error"` is the app's own
 * component for exactly this and carries `aria-live="assertive"`; the hand-rolled
 * `<p class="text-sm font-medium text-negative">` it replaces carried nothing.
 */
describe('/ manual-add modal — a refused save says why, audibly (#audit-1.0)', () => {
	it('announces the server refusal instead of only colouring it red', async () => {
		expect.assertions(2);

		await render(Page, {
			data: buildData({ upcomingBillsHasStreams: true }),
			form: { createTransactionError: 'Choisissez une catégorie.' } as ActionData
		});

		await userEvent.click(page.getByRole('button', { name: m.dashboard_manual_entry() }).first());

		const message = page.getByText('Choisissez une catégorie.').first();
		await expect.element(message).toBeInTheDocument();

		// The live region is the assertion, not the colour: assertive, because a refused save is not
		// something to mention at the next convenient pause.
		const liveRegion = message.element().closest('[aria-live]');
		expect(liveRegion?.getAttribute('aria-live')).toBe('assertive');
	});
});

/**
 * An expense is a type, not a typed minus: iOS's decimal keypad has no minus key (WebKit bug
 * 193825). Tests run in `fr`.
 */
describe('/ manual-add modal: the type decides the sign', () => {
	const form = () => document.querySelector<HTMLFormElement>('form[action="?/createTransaction"]')!;
	const open = () =>
		userEvent.click(page.getByRole('button', { name: m.dashboard_manual_entry() }).first());
	const posted = () => new FormData(form()).get('direction');
	const chooseIncome = async () => {
		await userEvent.click(form().querySelector('button[aria-label="Type"]')!);
		await userEvent.click(page.getByRole('option', { name: 'Revenu' }));
	};

	it('starts on the expense and posts the type chosen, with no minus to type', async () => {
		await render(Page, { data: buildData({ upcomingBillsHasStreams: true }), form: null });
		await open();

		expect(posted()).toBe('expense');
		const amount = form().querySelector<HTMLInputElement>('input[name="amount"]')!;
		expect(amount.placeholder).not.toContain('-');
		expect(amount.getAttribute('data-allow-negative')).toBe('false');

		await chooseIncome();
		expect(posted()).toBe('income');
	});

	it('is back on the expense when the dialog is opened again', async () => {
		await render(Page, { data: buildData({ upcomingBillsHasStreams: true }), form: null });
		await open();
		await chooseIncome();
		await userEvent.click(page.getByRole('button', { name: m.common_cancel() }));
		await expect.poll(form).toBeNull();
		await open();
		expect(posted()).toBe('expense');
	});

	// #1750: the key is what the server tells a form sent again from another one by.
	it('keeps one key while it is open, and takes another the next time', async () => {
		await render(Page, { data: buildData({ upcomingBillsHasStreams: true }), form: null });
		const key = () => new FormData(form()).get('formKey');
		await open();
		const first = key();
		expect(first).toMatch(/^[0-9a-f]{32}$/);
		await chooseIncome();
		form().reset();
		expect(key()).toBe(first);
		await userEvent.click(page.getByRole('button', { name: m.common_cancel() }));
		await expect.poll(form).toBeNull();
		await open();
		expect(key()).toMatch(/^[0-9a-f]{32}$/);
		expect(key()).not.toBe(first);
	});

	it('opens the note on demand, ready to type, and empty the next time', async () => {
		await render(Page, { data: buildData({ upcomingBillsHasStreams: true }), form: null });
		const note = () => form().querySelector<HTMLTextAreaElement>('textarea[name="note"]');
		const add = () =>
			userEvent.click(page.getByRole('button', { name: m.transactions_note_add() }));
		await open();
		expect(note()).toBeNull();
		await add();
		expect(document.activeElement).toBe(note());
		await userEvent.keyboard('Pour Léa');
		expect(new FormData(form()).get('note')).toBe('Pour Léa');
		await userEvent.click(page.getByRole('button', { name: m.common_cancel() }));
		await expect.poll(form).toBeNull();
		await open();
		expect(note()).toBeNull();
		await add();
		expect(note()?.value).toBe('');
	});
});

/**
 * The dashboard's custom-period form, the second instance of the same defect: a native
 * `type="date"` renders per the BROWSER's locale and ignores every `lang` attribute this app sets.
 * You reported it on /rapports; this screen has the identical control, which is why the fix is a
 * sweep and not a repair.
 *
 * SCOPED TO THE PERIOD FORM, deliberately. The manual-entry modal on this same page still carries a
 * native date field: it is a single date rather than a range, no shared single-date control existed
 * when this was written, and converting it is filed rather than done here. An unscoped
 * `input[type="date"]` assertion would either fail for that reason or quietly license leaving this
 * one native too.
 */
describe('/ dashboard — the custom period form uses the app’s own date field', () => {
	const CUSTOM_PERIOD = {
		key: 'custom',
		label: 'du 1 au 15 juillet 2026',
		from: new Date('2026-07-01T00:00:00.000Z'),
		to: new Date('2026-07-15T00:00:00.000Z'),
		fromDate: '2026-07-01',
		toDate: '2026-07-15',
		budgetMonth: '2026-07'
	} as PageData['period'];

	/**
	 * The panel that answers for the period, opened. #547 replaced the revealed `method="GET"` row
	 * with the Periode popover, so there is no form to scope to any more and the panel is the scope.
	 * It throws rather than returning null, so a page that renders no period control fails here
	 * instead of reporting zero native pickers over a control that is not there.
	 */
	async function openPeriodPanel(container: HTMLElement): Promise<HTMLElement> {
		// BOTH breakpoint chromes are in the DOM at every width and only one is displayed, so an
		// unscoped query returns the hidden one first and the click waits for ever on it. Same shape
		// as the /import capture that counted ten tiles for a five-tile grid.
		const triggers = [
			...container.querySelectorAll<HTMLButtonElement>(
				'[data-testid="period-trigger-group"] button'
			)
		];
		const trigger = triggers.find((button) => button.offsetParent !== null);
		if (!trigger) throw new Error(`no VISIBLE period trigger among ${triggers.length} in the DOM`);
		await userEvent.click(trigger);
		const panel = container.querySelector<HTMLElement>('[role="dialog"]');
		if (!panel) throw new Error('the period panel did not open');
		return panel;
	}

	it('carries no native date picker, and does carry the app’s two fields', async () => {
		expect.assertions(2);
		await page.viewport(1280, 900);

		const screen = await render(Page, { data: buildData({ period: CUSTOM_PERIOD }), form: null });
		const panel = await openPeriodPanel(screen.container as HTMLElement);

		expect(panel.querySelectorAll('input[type="date"]')).toHaveLength(0);
		// The positive half: `openPeriodPanel` already throws if the control is absent, and this pins
		// that the two fields inside it are the app's own rather than merely not-native.
		expect(panel.querySelectorAll('input[type="text"][inputmode="numeric"]')).toHaveLength(2);
	});

	it('opens on the period the page is showing, written in the app’s own grammar', async () => {
		expect.assertions(2);
		await page.viewport(1280, 900);
		// Replaces "submits ISO under from and to". There is no form and no hidden ISO input any
		// more: the panel navigates through `periodQueryOfRange`, whose output is pinned as a pure
		// function in periodPresets.spec.ts and against the server's own serialiser in
		// date-range.spec.ts, and end to end in e2e/period-filter-adoption.spec.ts.
		//
		// What survives AT THIS LEVEL is the half neither of those can see: that the panel is fed
		// this page's current period rather than a default or an empty pair. It separates "the
		// control shows the period the page is on" from "it opens blank", which look identical until
		// the reader applies and silently moves the period.
		const screen = await render(Page, { data: buildData({ period: CUSTOM_PERIOD }), form: null });
		const panel = await openPeriodPanel(screen.container as HTMLElement);
		const fields = [
			...panel.querySelectorAll<HTMLInputElement>('input[type="text"][inputmode="numeric"]')
		];

		expect(fields[0].value).toBe('01/07/2026');
		expect(fields[1].value).toBe('15/07/2026');
	});
});

describe('/ dashboard totals — linked transfers left out (#212)', () => {
	it('says once under the tiles that linked transfers are left out when the period holds one', async () => {
		const screen = await render(Page, {
			data: buildData({ transfersLeftOutCount: 2 }),
			form: null as ActionData
		});

		const sentences = screen.getByText(m.totals_linked_transfers_left_out());
		await expect.element(sentences).toBeInTheDocument();
		expect(sentences.elements()).toHaveLength(1);
	});

	it('says nothing about transfers when the period holds no linked leg', async () => {
		const screen = await render(Page, {
			data: buildData({ upcomingBillsHasStreams: true }),
			form: null as ActionData
		});

		// Calibration: the tiles the sentence would sit under did render.
		await expect.element(screen.getByText(m.reports_kpi_income()).first()).toBeInTheDocument();
		expect(screen.getByText(m.totals_linked_transfers_left_out()).elements()).toHaveLength(0);
	});
});

/**
 * #1481: when the period counted no row and some were left out in another currency, three zeros in
 * large type read as « no income ». The left-out line leads in their place, once.
 */
describe('/ dashboard totals — every row left out (#1481)', () => {
	const kpiLabels = (container: HTMLElement) =>
		[...container.querySelectorAll('dt')].filter(
			(dt) => dt.textContent?.trim() === m.reports_kpi_income()
		);
	const notices = (container: HTMLElement) =>
		container.querySelectorAll('[data-testid="left-out-notice"]');
	const SALARY = {
		id: 't1',
		date: '2026-07-15',
		label: 'Salaire',
		amountCents: 250_000,
		category: 'Revenus',
		source: 'manual'
	} as Transaction;

	// Separates « no counted row, rows left out » (lead, no tiles) from the ordinary footnote.
	it('leads with the left-out line in place of the tiles', async () => {
		const screen = await render(Page, {
			data: {
				...buildData({ upcomingBillsHasStreams: true }),
				leftOut: { count: 3, currencies: ['GBP'] }
			},
			form: null as ActionData
		});
		const container = screen.container as HTMLElement;

		expect(kpiLabels(container)).toHaveLength(0);
		expect(notices(container)).toHaveLength(1);
		expect(notices(container)[0].textContent?.trim()).toBe(
			'3 éléments en GBP, hors de vos totaux en EUR.'
		);
	});

	// Separates « a counted row exists » (tiles stay, footnote under them) from the lead.
	it('keeps the tiles and the footnote when the period counted a row', async () => {
		const screen = await render(Page, {
			data: {
				...buildData({ transactions: [SALARY] }),
				leftOut: { count: 3, currencies: ['GBP'] }
			},
			form: null as ActionData
		});
		const container = screen.container as HTMLElement;

		expect(kpiLabels(container)).toHaveLength(1);
		expect(notices(container)).toHaveLength(1);
		expect(notices(container)[0].textContent?.trim()).toBe(
			'3 éléments en GBP ne sont pas comptés dans ces totaux.'
		);
	});

	// Separates « nothing left out » (tiles as before, #1423 untouched) from the lead.
	it('keeps the tiles when nothing was left out', async () => {
		const screen = await render(Page, {
			data: buildData({ upcomingBillsHasStreams: true }),
			form: null as ActionData
		});

		expect(kpiLabels(screen.container as HTMLElement)).toHaveLength(1);
	});
});

describe('/ breakdown by type (#1295)', () => {
	it('names the section in words, with no count of « natures » beside it', async () => {
		const data = buildData({ upcomingBillsHasStreams: true });
		const screen = await render(Page, {
			data: {
				...data,
				natureAnalysis: { ...EMPTY_NATURE_ANALYSIS, spendingCents: -5_000, feeCents: -300 }
			},
			form: null as ActionData
		});

		const toggle = screen.getByRole('button', {
			name: m.dashboard_analysis_heading(),
			exact: true
		});
		await expect.element(toggle).toBeInTheDocument();
		expect(toggle.element().textContent?.trim()).toBe(m.dashboard_analysis_heading());
	});
});

/** #1882: the blocks follow the member's layout, and what is hidden never takes a late payment with it. */
describe('/ dashboard, a layout of the member', () => {
	const shown = (container: Element) => {
		const text = container.textContent!;
		return [
			m.dashboard_recent_transactions_heading(),
			m.dashboard_analysis_heading(),
			m.reports_budget_tracking_title(),
			m.dashboard_upcoming_title(),
			m.dashboard_forecast_title()
		]
			.filter((title) => text.includes(title))
			.sort((a, b) => text.indexOf(a) - text.indexOf(b));
	};
	const open = (dashboardLayout?: DashboardLayout, overdueCount = 0) =>
		render(Page, {
			data: buildData({ upcomingBillsHasStreams: true, dashboardLayout, overdueCount }),
			form: null as ActionData
		});
	const hidden: DashboardLayout = {
		grid: [
			{ name: 'forecast', x: 0, w: 12, h: 8 },
			{ name: 'transactions', x: 0, w: 7, h: 18 },
			{ name: 'budgets', x: 7, w: 5, h: 7 },
			{ name: 'goals', x: 7, w: 5, h: 5 }
		],
		order: null,
		hidden: ['bills', 'analysis']
	};
	const late = m.dashboard_todo_late_bills_many({ count: 2 });

	it('draws the blocks in their order, without the hidden ones', async () => {
		const { container } = await open(hidden);
		expect(shown(container)).toEqual([
			m.dashboard_forecast_title(),
			m.dashboard_recent_transactions_heading(),
			m.reports_budget_tracking_title()
		]);
	});

	it('moves the late payments to the to-do list once their block is hidden', async () => {
		const { container } = await open(hidden, 2);
		expect(container.textContent).toContain(late);
		expect(container.querySelector('main a[href="/upcoming-bills"]')).not.toBeNull();
	});

	it('does not say them twice while the block is there', async () => {
		const { container } = await open(undefined, 2);
		expect(container.textContent).not.toContain(late);
	});

	it('says so when every block is hidden, and still offers the pencil', async () => {
		const screen = await open({
			grid: [],
			order: null,
			hidden: ['transactions', 'analysis', 'budgets', 'goals', 'bills', 'forecast']
		});
		await expect.element(screen.getByText(m.layout_all_hidden())).toBeInTheDocument();
		await expect.element(screen.getByRole('button', { name: m.layout_edit() })).toBeInTheDocument();
	});

	it('opens the computer editor from a page left empty', async () => {
		await page.viewport(1280, 900);
		const screen = await open({ grid: [], order: null, hidden: [...dashboardBlocks.names] });
		await screen.getByRole('button', { name: m.layout_edit() }).click();
		await expect.element(screen.getByText(m.layout_add_block())).toBeVisible();
	});

	it('goes back to the default heights, not to those of the page it leaves', async () => {
		await page.viewport(1280, 900);
		const tall: DashboardLayout = {
			...hidden,
			grid: hidden.grid!.map((tile) => (tile.name === 'goals' ? { ...tile, h: 24 } : tile))
		};
		const { container, getByRole } = await open(tall);
		await getByRole('button', { name: m.layout_edit() }).click();
		await getByRole('button', { name: m.layout_default() }).click();
		const goals = () =>
			container.querySelector('[data-block="goals"]')!.getBoundingClientRect().height;
		await expect.poll(goals).toBeLessThan(400);
	});

	it('restores the page and the focus on « Cancel »', async () => {
		await page.viewport(1280, 900);
		const screen = await open(hidden);
		await screen.getByRole('button', { name: m.layout_edit() }).click();
		await screen
			.getByRole('button', {
				name: m.layout_remove_aria({ name: m.savings_goals_title() })
			})
			.click();
		await screen.getByRole('button', { name: m.common_cancel(), exact: true }).click();
		await expect.element(screen.getByRole('button', { name: m.layout_edit() })).toHaveFocus();
		expect(shown(screen.container)[0]).toBe(m.dashboard_forecast_title());
	});
});
