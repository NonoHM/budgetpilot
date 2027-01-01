import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page, userEvent } from 'vitest/browser';
import '../layout.css';
import type { MonthlyReport } from '$lib/server/reports/monthly';
import * as m from '$lib/paraglide/messages';
import { isoToDisplay } from '$lib/domain/dateField';
import { formatCents } from '$lib/domain/budget';
import { formatPercent } from '$lib/domain/typography';
import Page from './+page.svelte';
import type { PageData } from './$types';

/** Same rule SplitBadge's own `detail` uses, called rather than retyped — `formatCents` puts a
 *  narrow no-break space before "€", which a hand-typed literal gets silently wrong. */
function detailOf(parts: { category: string; amountCents: number }[]): string {
	return parts
		.map((part) => `${part.category} ${formatCents(Math.abs(part.amountCents))}`)
		.join(', ');
}

/**
 * Task 2 of the detection-window-upper-bound chantier: `emptyState` distinguishes "nothing
 * detected yet" from "detected streams have all gone stale", so the forecast panel must render a
 * different EmptyState for each rather than collapsing both into one sentence. Asserted against
 * the Paraglide message, never a hardcoded French literal (CLAUDE.md).
 */

const PERIOD: PageData['period'] = {
	key: 'this-month',
	label: 'juillet 2026',
	from: new Date('2026-07-01T00:00:00.000Z'),
	to: new Date('2026-08-01T00:00:00.000Z'),
	fromDate: '2026-07-01',
	toDate: '2026-08-01',
	budgetMonth: '2026-07'
};

// Hand-built rather than via `buildPeriodReport` — that helper lives in `$lib/server/reports/monthly`,
// which transitively pulls in Prisma and cannot be imported from a browser-environment component spec.
// `transactionCount: 1` is the only field the forecast section's own gate (`hasData`) reads.
function buildReport(): MonthlyReport {
	return {
		month: PERIOD.label,
		incomeCents: 0,
		expenseCents: 0,
		balanceCents: 0,
		transactionCount: 1,
		transfersLeftOutCount: 0,
		expenseAveragePerDayCents: 0,
		savingsRate: null,
		topCategories: [],
		expenseCategoryCount: 0,
		largestExpenses: [],
		recurringPayments: [],
		natureAnalysis: {
			incomeCents: 0,
			spendingCents: 0,
			investmentCents: 0,
			transferCents: 0,
			refundCents: 0,
			feeCents: 0,
			uncategorizedCents: 0
		},
		takeaways: []
	};
}

function buildData(
	emptyState: PageData['cashFlowForecast']['emptyState'],
	view: PageData['view'] = 'period'
): PageData {
	return {
		todayIso: '2026-06-17',
		view,
		user: { email: 'user@example.com', role: 'USER' },
		baseDenomination: { currency: 'EUR', exponent: 2 },
		period: PERIOD,
		categoryColors: {},
		periodQuery: 'period=this-month',
		report: buildReport(),
		incomeExpenseByMonth: [],
		cashFlow: { income: [], expenses: [], totalCents: 0, leftOverCents: 0, beyondIncomeCents: 0 },
		cashFlowForecast: {
			hasBalanceAnchor: false,
			days: [],
			todayIndex: 0,
			flows: [],
			emptyState
		},
		forecastDays: 90,
		converted: { count: 0, currencies: [] },
		leftOut: { count: 0, currencies: [] }
	} as PageData;
}

describe('/reports largest expenses, large amounts (#1744)', () => {
	it.each([
		[1024, 125_075, 2],
		[1024, 312_687_500_000, 1],
		[1280, 312_687_500_000, 2]
	])('shows them whole at %i (%i)', async (width, amountCents, columns) => {
		await page.viewport(width, 800);
		const data = buildData('none-detected');
		data.report = {
			...buildReport(),
			largestExpenses: [
				{
					label: 'Agence Lumen Loyer - Logement',
					amountCents,
					category: 'Logement',
					splitIndicator: null
				}
			]
		};
		const { container } = await render(Page, { data });
		// The page beside the navigation: 784 px at 1024, 1040 px at 1280.
		(container as HTMLElement).style.width = width === 1024 ? '784px' : '1040px';
		await document.fonts.ready;
		const card = [...container.querySelectorAll('table')]
			.find((table) => table.textContent!.includes('Agence Lumen'))!
			.closest('.overflow-hidden')!;
		expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth);
		expect(getComputedStyle(card.parentElement!).gridTemplateColumns.split(' ')).toHaveLength(
			columns
		);
	});
});

describe('/reports largest expenses — split indicator (PR6)', () => {
	it('shows an INERT répartition badge on a split expense, and none on an unsplit one', async () => {
		expect.assertions(3);

		const data = buildData('none-detected');
		data.report = {
			...buildReport(),
			transactionCount: 2,
			largestExpenses: [
				{
					label: 'Loyer - Logement',
					amountCents: 80_000,
					category: 'Logement',
					splitIndicator: {
						dominantCategory: 'Logement',
						dominantNature: 'spending',
						otherCategoryCount: 1,
						partCount: 2,
						parts: [
							{ category: 'Assurance', amountCents: -20_000 },
							{ category: 'Logement', amountCents: -60_000 }
						]
					}
				},
				{
					label: 'Courses - Alimentation',
					amountCents: 4_000,
					category: 'Alimentation',
					splitIndicator: null
				}
			]
		};

		const screen = await render(Page, { data });

		// Never `interactive` on this surface: the desktop card wraps the table in
		// `overflow-hidden` on both axes, which would clip the hover bubble (see +page.svelte). Named
		// by the exact aria-label the interactive branch would set, rather than by role — the period
		// forms carry their own submit buttons.
		const interactiveName = m.splits_row_badge_others_detail({
			count: 2,
			detail: detailOf([
				{ category: 'Assurance', amountCents: -20_000 },
				{ category: 'Logement', amountCents: -60_000 }
			])
		});
		expect(document.querySelector(`[aria-label="${interactiveName}"]`)).toBeNull();

		await expect
			.element(screen.getByText(m.splits_row_badge_others_short({ count: 2 })).first())
			.toBeInTheDocument();
		// The desktop table and the mobile card both render in the DOM at once (CSS, not `{#if}`,
		// picks the visible one — same shape CLAUDE.md records for the flows/upcoming-bills tables),
		// so the split row's sentence legitimately appears twice, and the unsplit row's never does.
		expect(screen.getByText(m.splits_row_badge_others_short({ count: 2 })).elements()).toHaveLength(
			2
		);
	});
});

describe('/reports forecast panel — split empty-state copy (Task 2)', () => {
	it("renders the 'nothing detected yet' copy when emptyState is 'none-detected'", async () => {
		expect.assertions(3);

		const screen = await render(Page, { data: buildData('none-detected', 'forecast') });

		await expect.element(screen.getByText(m.reports_forecast_empty_title())).toBeInTheDocument();
		expect(screen.container.textContent).not.toContain(m.reports_forecast_stale_title());
		// The chart only renders on the populated branch (emptyState === null) — its own caption,
		// carried both as the SVG's aria-label and the sr-only table's <caption>, must be absent here.
		expect(screen.container.textContent).not.toContain(m.forecast_chart_caption());
	});

	it("renders the 'gone stale' copy when emptyState is 'all-stale'", async () => {
		expect.assertions(3);

		const screen = await render(Page, { data: buildData('all-stale', 'forecast') });

		await expect.element(screen.getByText(m.reports_forecast_stale_title())).toBeInTheDocument();
		expect(screen.container.textContent).not.toContain(m.reports_forecast_empty_title());
		expect(screen.container.textContent).not.toContain(m.forecast_chart_caption());
	});

	/**
	 * #202, and this REPLACES a pair of tests that pinned the opposite. See the twin block in
	 * `src/routes/page.svelte.spec.ts` for the full argument; in short, `#annexe-recurrences`
	 * renders behind `{#if report.recurringPayments.length > 0}` and that list is anti-correlated
	 * with the state offering the link, so the empty state's one action did nothing.
	 */
	it("offers no dead anchor in the 'none-detected' branch", async () => {
		expect.assertions(2);

		const screen = await render(Page, { data: buildData('none-detected', 'forecast') });

		expect(screen.container.querySelector('a[href="#annexe-recurrences"]')).toBeNull();
		// The control beside the emptiness assertion.
		expect(screen.container.textContent).toContain(m.reports_forecast_empty_title());
	});

	it("offers no dead anchor in the 'all-stale' branch either", async () => {
		expect.assertions(2);

		const screen = await render(Page, { data: buildData('all-stale', 'forecast') });

		expect(screen.container.querySelector('a[href="#annexe-recurrences"]')).toBeNull();
		expect(screen.container.textContent).toContain(m.reports_forecast_stale_title());
	});

	/**
	 * Fix round 1, IMPORTANT #2: the populated branch now gates on `cashFlowForecast.emptyState
	 * === null`, the total discriminator, rather than a separately re-derived
	 * `flows.some(f => f.feedsProjection)` boolean that could silently diverge from it. This is the
	 * render path that coupling used to guard and is otherwise unexercised by the two tests above.
	 */
	it('renders the populated forecast (chart + flows table), not an empty state, when emptyState is null', async () => {
		expect.assertions(4);

		const data = buildData(null, 'forecast');
		data.cashFlowForecast.flows = [
			{
				id: 'tx-netflix',
				category: 'Abonnements',
				direction: 'expense',
				cadence: 'monthly',
				status: 'confirmed',
				confidence: 'high',
				label: 'Netflix',
				averageAmountCents: -1_399,
				lastDate: '2026-07-01',
				feedsProjection: true
			}
		];

		const screen = await render(Page, { data });

		// A desktop and a mobile copy of the flows table render simultaneously (CSS hides one per
		// breakpoint, not the DOM). Asserting a length of 2 — not `.first()` — so a regression that
		// stops one copy from rendering (e.g. a breakpoint class typo) fails this test instead of
		// staying green on the surviving copy: the "filtered to the expected set before comparing"
		// shape this project has been bitten by before.
		await expect
			.element(screen.getByText(m.reports_forecast_flows_title()).first())
			.toBeInTheDocument();
		expect(screen.getByText(m.reports_forecast_flows_title()).elements()).toHaveLength(2);
		expect(screen.container.textContent).not.toContain(m.reports_forecast_empty_title());
		expect(screen.container.textContent).not.toContain(m.reports_forecast_stale_title());
	});

	// #1912: the largest first, whatever their sign and the order they were detected in.
	it('shows the three largest flows, then all of them, in the table and the cards', async () => {
		const data = buildData(null, 'forecast');
		data.cashFlowForecast.flows = [1_399, 285_000, 4_000, 98_000, 700].map((cents, i) => ({
			id: `flow-${i}`,
			category: 'Abonnements',
			direction: cents === 285_000 ? 'income' : 'expense',
			cadence: 'monthly',
			status: 'confirmed',
			confidence: 'high',
			label: `Flux ${cents}`,
			averageAmountCents: cents === 285_000 ? cents : -cents,
			lastDate: '2026-07-01',
			feedsProjection: cents !== 700
		}));
		const screen = await render(Page, { data });
		const labels = (id: string) =>
			document
				.getElementById(id)
				?.textContent?.match(/Flux \d+/g)
				?.map((one) => one.slice(5));
		const ids = ['forecast-flows', 'forecast-flows-cards'];
		for (const id of ids) expect(labels(id)).toEqual(['285000', '98000', '4000']);

		document.querySelector<HTMLButtonElement>('[aria-controls="forecast-flows"]')?.click();
		await expect.poll(() => labels(ids[0])).toEqual(['285000', '98000', '4000', '1399']);
		expect(labels(ids[1])).toEqual(labels(ids[0]));
		expect(screen.container.textContent).toContain(m.common_see_less());
	});
});

/**
 * The donut centre was the only money figure in the app not going through `formatCents`.
 *
 * Measured in a real browser before the fix: the centre read « Total 215 € » while the header 8 px
 * above it read « 214,50 € », for the same figure, because the centre was
 * `${Math.round(cents / 100)} €`. The same expression emitted no thousands separator either, so a
 * large total rendered as « 1005002785 € ».
 *
 * The fit is MEASURED, not assumed. Routing through `formatCents` makes the string longer (decimals
 * and separators), and the centre is a fixed inset inside a fixed-diameter ring, so "it will
 * probably still fit" is exactly the kind of claim this repo does not accept. The stylesheet import
 * at the top of this file is what makes those numbers real rather than UA defaults.
 */
describe('/reports donut centre — formatCents, and whether it still fits', () => {
	/** The audit instance's own figure, so the assertion is the one that was measured on screen. */
	const EXPENSE_CENTS = 21_450;

	function donutData(expenseCents: number): PageData {
		const data = buildData(null);
		return {
			...data,
			report: {
				...data.report,
				expenseCents,
				topCategories: [
					{
						category: 'Loisirs',
						amountCents: -Math.round(expenseCents * 0.6),
						transactionCount: 3,
						percentageOfExpenses: 0.6
					},
					{
						category: 'Transport',
						amountCents: -Math.round(expenseCents * 0.4),
						transactionCount: 2,
						percentageOfExpenses: 0.4
					}
				]
			}
		} as PageData;
	}

	// #2016
	it('moves the ring to another period, not to other figures', async () => {
		const shares = (first: number, fromDate = '2026-07-01') => {
			const data = donutData(EXPENSE_CENTS);
			const topCategories = data.report!.topCategories.map((category, i) => ({
				...category,
				percentageOfExpenses: i === 0 ? first : 1 - first
			}));
			return {
				...data,
				period: { ...data.period, fromDate },
				report: { ...data.report, topCategories }
			} as PageData;
		};
		const { container, rerender } = await render(Page, { data: shares(0.6) });
		const ring = () =>
			[...container.querySelectorAll('circle')].map((c) => c.getAttribute('stroke-dasharray'));
		const later = () => new Promise((done) => setTimeout(done, 200));
		const before = ring();
		await rerender({ data: shares(0.5) });
		const still = ring();
		expect(still).not.toEqual(before);
		await later();
		expect(ring()).toEqual(still);

		await rerender({ data: shares(0.1, '2026-06-01') });
		await later();
		const moving = ring();
		expect(moving).not.toEqual(still);
		await expect.poll(ring).not.toEqual(moving);
	});

	/** The centre value is the second span of the absolutely-positioned inner disc. */
	function centerValueElement(container: HTMLElement): HTMLElement {
		const disc = container.querySelector<HTMLElement>('div.absolute.rounded-full');
		if (!disc) throw new Error('donut centre disc not found — the chart did not render');
		const spans = disc.querySelectorAll<HTMLElement>('span');
		return spans[spans.length - 1];
	}

	it('prints 214,50 € where it used to print 215 €', async () => {
		expect.assertions(2);

		const screen = await render(Page, { data: donutData(EXPENSE_CENTS) });
		const value = centerValueElement(screen.container as HTMLElement);

		// Non-breaking spaces in the French currency format, normalised so the assertion is about
		// the figure rather than about Intl's separator choice.
		const text = value.textContent?.replace(/[\u00A0\u202F\u2009]/g, ' ').trim();
		expect(text).toBe('214,50 €');
		// The rounded figure is gone: it is the same number the header states, to the cent.
		expect(text).not.toBe('215 €');
	});

	it('separates thousands, where the old expression ran the digits together', async () => {
		expect.assertions(1);

		const screen = await render(Page, { data: donutData(100_500_278_500) });
		const value = centerValueElement(screen.container as HTMLElement);
		const text = value.textContent?.replace(/[\u00A0\u202F\u2009]/g, ' ').trim();

		expect(text).toBe('1 005 002 785,00 €');
	});

	// Owner 2026-12-05: a card around the one period control was weight for nothing. Separates the
	// carded picker (a bordered parent) from the bare one.
	it('sets the mobile period picker on the page, not in a card of its own', async () => {
		await page.viewport(390, 844);
		const screen = await render(Page, { data: donutData(EXPENSE_CENTS) });
		const panel = [
			...(screen.container as HTMLElement).querySelectorAll<HTMLElement>('[data-period-panel]')
		].find((el) => el.checkVisibility())!;
		expect(panel).toBeDefined();
		expect(getComputedStyle(panel.parentElement!).borderTopWidth).toBe('0px');
	});

	it('fits the centre disc at the real figure, at 390 and at 1280', async () => {
		expect.assertions(4);

		await page.viewport(390, 844);
		const mobile = await render(Page, { data: donutData(EXPENSE_CENTS) });
		const mobileValue = centerValueElement(mobile.container as HTMLElement);
		const mobileDisc = mobileValue.parentElement as HTMLElement;

		// ABSOLUTE, not relative. A value-against-disc comparison alone would hold in a world where
		// no stylesheet was loaded at all and both boxes fell back to UA defaults, so the disc's own
		// width is asserted first: `inset-[22px]` inside a 176 px ring is 132 px, and reading that
		// number back is what proves layout.css is really in effect here.
		expect(Math.round(mobileDisc.getBoundingClientRect().width)).toBe(132);
		expect(mobileValue.getBoundingClientRect().width).toBeLessThanOrEqual(132);

		await page.viewport(1280, 800);
		const desktop = await render(Page, { data: donutData(EXPENSE_CENTS) });
		const desktopValue = centerValueElement(desktop.container as HTMLElement);
		const desktopDisc = desktopValue.parentElement as HTMLElement;

		// The tighter of the two: `lg:inset-[15px]` inside a 128 px ring. This is the box the fix
		// had to be measured against, and « 214,50 € » at `lg:text-base` is 55,4 px inside it.
		expect(Math.round(desktopDisc.getBoundingClientRect().width)).toBe(98);
		expect(desktopValue.getBoundingClientRect().width).toBeLessThanOrEqual(98);
	});

	// The boundary: a figure that used to spill over the ring (#1744) now shrinks inside it, on both
	// widths. Whole, never clipped or ellipsised: a cut money figure is a false one.
	it.each([390, 1280])('holds a billion euros inside the disc, whole, at %i', async (width) => {
		await page.viewport(width, 844);
		const screen = await render(Page, { data: donutData(100_500_278_500) });
		const value = centerValueElement(screen.container as HTMLElement);
		const disc = value.parentElement as HTMLElement;

		expect(Math.round(disc.getBoundingClientRect().width)).toBe(132);
		expect(value.getBoundingClientRect().width).toBeLessThanOrEqual(132);
		expect(value.textContent?.replace(/\s/g, ' ').trim()).toBe('1 005 002 785,00 €');
		expect(getComputedStyle(value).textOverflow).toBe('clip');
		expect(getComputedStyle(value).overflowX).toBe('visible');
	});
});

/**
 * The forecast's "flows included in the calculation" table keyed its `#each` on
 * `label:category:direction`, and `detectRecurringFlows` can legitimately emit SEVERAL flows
 * carrying all three: `getSimilarAmountGroups` splits one merchant+category group into one flow
 * per amount band, and every flow born of that split inherits the same label, category and
 * direction from the same group. A duplicate key is a RUNTIME THROW in Svelte 5, retained in
 * production builds, and it tears down the whole hydrated tree — the measured symptom was a blank
 * white page at /reports, not a mis-ordered row.
 *
 * The trigger is ordinary: a merchant paid recurrently at two amount levels in one category (a
 * weekly shop plus a mid-week top-up at the same supermarket). Nothing on the route recovers,
 * because the collision does not depend on the selected period.
 *
 * Two flows, deliberately identical in every field the OLD key read and different in the one it
 * did not, so this fails on the key and on nothing else.
 */
describe('/reports forecast flows — two amount bands of one merchant (#audit-1.0)', () => {
	function bandedFlow(averageAmountCents: number): PageData['cashFlowForecast']['flows'][number] {
		return {
			id: `tx-${averageAmountCents}`,
			category: 'Alimentation',
			direction: 'expense',
			cadence: 'weekly',
			status: 'confirmed',
			confidence: 'high',
			label: 'Carrefour Market - Alimentation',
			averageAmountCents,
			lastDate: '2026-07-28',
			feedsProjection: true
		};
	}

	it('renders one row per band instead of throwing on a duplicate key', async () => {
		expect.assertions(2);

		const data = buildData(null, 'forecast');
		data.cashFlowForecast = {
			...data.cashFlowForecast,
			flows: [bandedFlow(8_000), bandedFlow(2_500)]
		};

		await render(Page, { data });

		// The two bands' amounts are what distinguishes the rows; the desktop table and the mobile
		// card list both render every flow, so each amount appears twice on the page.
		await expect
			.element(page.getByText(formatCents(8_000), { exact: false }).first())
			.toBeInTheDocument();
		await expect
			.element(page.getByText(formatCents(2_500), { exact: false }).first())
			.toBeInTheDocument();
	});
});

/**
 * Sibling of the forecast-flows collision above, on the same route: `report.recurringPayments`
 * is keyed on `label:category:amountCents`, and `getRecurringPayments` can emit two entries
 * carrying all three — see `getRecurringPayments — stream identity` in monthly.spec.ts, which
 * proves two gym branches at one price group apart and display identically. Same runtime throw,
 * same blank page.
 */
describe('/reports recurring payments — two streams that display identically (#audit-1.0)', () => {
	function twinStream(id: string): MonthlyReport['recurringPayments'][number] {
		return {
			id,
			label: 'Salle De Sport Basic Fit Par',
			amountCents: 2_990,
			totalAmountCents: 5_980,
			count: 2,
			category: 'Loisirs',
			lastDate: '2026-06-16',
			confidence: 'moyenne'
		};
	}

	it('renders both streams instead of throwing on a duplicate key', async () => {
		expect.assertions(2);

		const data = buildData('none-detected');
		data.report = {
			...buildReport(),
			transactionCount: 4,
			recurringPayments: [twinStream('sub-nation-1'), twinStream('sub-bercy-1')]
		};

		const screen = await render(Page, { data });

		await expect
			.element(page.getByText('Salle De Sport Basic Fit Par').first())
			.toBeInTheDocument();

		// COUNTED, not merely present. The two streams are identical in every displayed field, so a
		// presence assertion passes just as happily on one row as on two — it would stay green if a
		// later change deduplicated them away, which is the other way to lose a stream. Counted off
		// the rendered text rather than a test-only attribute, so nothing test-shaped enters the
		// markup. Four, because this page renders both breakpoint trees at once (see #209), which
		// the forecast-flows case above documents too.
		const occurrences =
			(screen.container.textContent ?? '').split('Salle De Sport Basic Fit Par').length - 1;
		expect(occurrences).toBe(4);
	});
});

/**
 * A native `type="date"` renders jj/mm/aaaa or mm/dd/yyyy per the BROWSER's locale and ignores
 * every `lang` attribute this app sets, so the same build showed two different formats on two
 * machines. `ui/PeriodFilter.svelte` refused it on /transactions for that reason; this period form
 * kept it, which is the instance reported against 0.14.0.
 *
 * Asserted on the ELEMENT, not on what it displays. A native picker on a French machine renders
 * exactly the string a correct field renders, so reading the text would pass here and fail on a
 * reader's en-US browser, which is precisely the defect. The attribute is the only observation that
 * separates the two states on any one machine.
 */
describe('/reports — the period control uses the app’s own date field', () => {
	/**
	 * The visible chrome's period panel, opened. #547 replaced the two `method="GET"` forms with the
	 * Periode popover, so there is no form to read and the panel is the scope.
	 *
	 * BOTH breakpoint trees are in the DOM at every width (#209), and only one is displayed, so this
	 * picks by `offsetParent`. An unscoped query returns the hidden chrome's trigger first and a
	 * click on it waits for ever. It throws rather than returning null, so a page rendering no
	 * period control fails here instead of reporting zero native pickers over a control that is not
	 * there.
	 */
	async function openVisiblePeriodPanel(container: HTMLElement): Promise<HTMLElement> {
		const triggers = [
			...container.querySelectorAll<HTMLButtonElement>(
				'[data-testid="period-trigger-group"] button'
			)
		];
		const trigger = triggers.find((button) => button.offsetParent !== null);
		if (!trigger) throw new Error(`no VISIBLE period trigger among ${triggers.length} in the DOM`);
		await userEvent.click(trigger);
		const panels = [...container.querySelectorAll<HTMLElement>('[role="dialog"]')];
		const panel = panels.find((node) => node.offsetParent !== null);
		if (!panel) throw new Error(`no VISIBLE period panel among ${panels.length} in the DOM`);
		return panel;
	}

	it('carries no native date picker, at either width', async () => {
		expect.assertions(4);

		for (const [width, height] of [
			[1280, 900],
			[390, 844]
		] as const) {
			await page.viewport(width, height);
			const screen = await render(Page, { data: buildData(null) });
			const panel = await openVisiblePeriodPanel(screen.container as HTMLElement);

			expect(panel.querySelectorAll('input[type="date"]')).toHaveLength(0);
			// The positive half. Scoped to the OPEN panel rather than to the container, so this
			// counts the two fields of the chrome actually on screen. An assertion that only forbade
			// the native input would pass on a page that rendered no period control at all, which is
			// why `openVisiblePeriodPanel` throws.
			expect(panel.querySelectorAll('input[type="text"][inputmode="numeric"]')).toHaveLength(2);
		}
	});

	it('opens on the period the page is showing, at either width', async () => {
		expect.assertions(4);
		// Replaces "submits ISO under from and to". There is no form and no hidden ISO input any
		// more: the panel navigates through `periodQueryOfRange`, pinned as a pure function in
		// periodPresets.spec.ts, against the server's own serialiser in date-range.spec.ts, and end
		// to end in e2e/period-filter-adoption.spec.ts.
		//
		// What survives at THIS level is what none of those can see: that each chrome is fed this
		// page's current period. It separates "the control shows the period the page is on" from "it
		// opens blank", which look identical until the reader applies and silently moves the period.
		for (const [width, height] of [
			[1280, 900],
			[390, 844]
		] as const) {
			await page.viewport(width, height);
			const screen = await render(Page, { data: buildData(null) });
			const panel = await openVisiblePeriodPanel(screen.container as HTMLElement);
			const fields = [
				...panel.querySelectorAll<HTMLInputElement>('input[type="text"][inputmode="numeric"]')
			];

			expect(fields[0].value).toBe(isoToDisplay(PERIOD.fromDate));
			expect(fields[1].value).toBe(isoToDisplay(PERIOD.toDate));
		}
	});
});

describe('/reports totals — linked transfers left out (#212)', () => {
	// The sentence is the only place the member learns why income and expenses are lower than the
	// sum of the rows; it shows only when the period really holds a linked leg.
	it('says once that linked transfers are left out when the period holds one', async () => {
		const data = buildData('none-detected');
		data.report.transfersLeftOutCount = 1;
		const screen = await render(Page, { data });

		const sentences = screen.getByText(m.totals_linked_transfers_left_out());
		await expect.element(sentences).toBeInTheDocument();
		expect(sentences.elements()).toHaveLength(1);
	});

	it('says nothing about transfers when the period holds no linked leg', async () => {
		const screen = await render(Page, { data: buildData('none-detected') });

		// Calibration: the figures the sentence would sit under did render.
		await expect
			.element(screen.getByText(m.reports_kpi_balance(), { exact: true }).first())
			.toBeInTheDocument();
		expect(screen.getByText(m.totals_linked_transfers_left_out()).elements()).toHaveLength(0);
	});
});

// Owner 2026-11-27: three views behind tabs. Separates « each view shows its own sections and only
// the period view has the period control » from one long page or a control that applies nowhere.
describe('/reports views', () => {
	it.each([
		['period', 'cash-flow-heading'],
		['monthly', 'month-flow-heading'],
		['forecast', null]
	] as const)('the %s view shows its own sections only', async (view, heading) => {
		await render(Page, { data: buildData(null, view) });
		await expect
			.element(page.getByRole('navigation', { name: m.reports_views_label() }))
			.toBeInTheDocument();
		const current = document.querySelector('nav a[aria-current="page"]');
		expect(current?.getAttribute('href')).toBe(
			view === 'period' ? '/reports?period=this-month' : `/reports?period=this-month&view=${view}`
		);
		const shown = ['cash-flow-heading', 'month-flow-heading'].filter((id) =>
			document.getElementById(id)
		);
		expect(shown).toEqual(heading ? [heading] : []);
		expect(document.querySelectorAll('[data-period-panel]').length > 0).toBe(view === 'period');
		// The forecast's landmark, named by its heading; the tab is its only visible label.
		expect(
			document.querySelectorAll(`section[aria-label="${m.reports_forecast_heading()}"]`).length
		).toBe(view === 'forecast' ? 1 : 0);
	});
});

/**
 * #1408: the donut header said « 5 categories » over a total spread across six, and the sixth was
 * an unlabelled grey arc, so the legend summed to 97 %. The header now counts every category in
 * the total and the remainder is a named legend row.
 */
describe('/reports donut — counts every category in the total (#1408)', () => {
	const shares = [0.4, 0.25, 0.15, 0.1, 0.07];

	function sixCategoryData(): PageData {
		const data = buildData(null);
		return {
			...data,
			report: {
				...data.report,
				expenseCents: 10_000,
				expenseCategoryCount: 6,
				topCategories: shares.map((share, i) => ({
					category: `Category ${i}`,
					amountCents: share * 10_000,
					transactionCount: 1,
					percentageOfExpenses: share
				}))
			}
		} as PageData;
	}

	it('says 6 categories in the header, not 5', async () => {
		expect.assertions(1);
		await render(Page, { data: sixCategoryData() });
		const count = m.reports_donut_category_count_many({ count: 6 });
		// textContent, not toHaveTextContent: that one collapses formatCents' narrow no-break space.
		const meta = page.getByText(count, { exact: false }).element();
		expect(meta.textContent).toBe(`${formatCents(10_000)} · ${count}`);
	});

	// #2021: the amounts said add up to the total in the middle, the remainder included.
	it('says the amount of every slice, the remainder included', async () => {
		expect.assertions(1);
		const screen = await render(Page, { data: sixCategoryData() });
		const said = [...(screen.container as HTMLElement).querySelectorAll('[data-slice] button')].map(
			(slice) => slice.getAttribute('aria-label')!.split(' · ')[1]
		);
		expect(said).toEqual([4_000, 2_500, 1_500, 1_000, 700, 300].map((cents) => formatCents(cents)));
	});

	it('renders when a category is literally named like the remainder row', async () => {
		expect.assertions(1);
		// The legend was keyed on its label, so this name made the keyed each throw.
		const data = sixCategoryData();
		data.report.topCategories[0].category = m.reports_donut_other_one({ count: 1 });
		const screen = await render(Page, { data });
		const labels = [...(screen.container as HTMLElement).querySelectorAll('ul li span')].filter(
			(span) => span.textContent?.trim() === m.reports_donut_other_one({ count: 1 })
		);
		expect(labels).toHaveLength(2);
	});

	it('names a remainder of two as « 2 other categories »', async () => {
		expect.assertions(1);
		const data = sixCategoryData();
		data.report.expenseCategoryCount = 7;
		const screen = await render(Page, { data });
		const label = m.reports_cash_flow_other({ count: '2' });
		const rows = [...(screen.container as HTMLElement).querySelectorAll('ul li span')].filter(
			(span) => span.textContent?.trim() === label
		);
		expect(rows).toHaveLength(1);
	});

	it('names the remainder « 1 other category » at 3 %, so the legend sums to 100 %', async () => {
		expect.assertions(1);
		const screen = await render(Page, { data: sixCategoryData() });
		const rows = [...(screen.container as HTMLElement).querySelectorAll('ul li')]
			.map((li) => [...li.querySelectorAll('span')].map((span) => span.textContent?.trim()))
			.filter(([label]) => label === m.reports_donut_other_one({ count: 1 }));
		expect(rows).toEqual([[m.reports_donut_other_one({ count: 1 }), formatPercent(3)]]);
	});
});

// #1295 W0 reports: a breakdown with one part is not drawn (a single bar at 100 % says nothing the expense figure does not).
describe('/reports period view — what each line says (#1295)', () => {
	it('leaves out the breakdown by type when it has a single part', async () => {
		const data = buildData('none-detected');
		data.report.natureAnalysis = { ...data.report.natureAnalysis, spendingCents: 5_000 };
		const screen = await render(Page, { data });

		await expect
			.element(screen.getByText(m.reports_kpi_balance(), { exact: true }).first())
			.toBeInTheDocument();
		expect(screen.getByText(m.reports_nature_title(), { exact: true }).elements()).toHaveLength(0);
	});

	it('draws the breakdown by type once it has two parts', async () => {
		const data = buildData('none-detected');
		data.report.natureAnalysis = {
			...data.report.natureAnalysis,
			spendingCents: 5_000,
			feeCents: 300
		};
		const screen = await render(Page, { data });

		await expect
			.element(screen.getByText(m.reports_nature_title(), { exact: true }))
			.toBeInTheDocument();
	});
});

describe('/reports left-out notice (#1584)', () => {
	it.each(['period', 'monthly', 'forecast'] as const)('shows once on the %s view', async (view) => {
		expect.assertions(2);

		const data = buildData('none-detected', view);
		data.leftOut = { count: 1, currencies: ['USD'] };

		const screen = await render(Page, { data });

		const notices = screen.getByTestId('left-out-notice');
		await expect
			.element(notices)
			.toHaveTextContent(m.left_out_currency_notice_one({ currencies: 'USD' }));
		expect(notices.elements()).toHaveLength(1);
	});
});

describe('/reports headline (#1877)', () => {
	const NBSP = /[\u00a0\u202f]/g;
	const read = async (report: Partial<MonthlyReport>) => {
		const data = buildData('none-detected');
		data.report = { ...data.report, ...report };
		const { container } = await render(Page, { data });
		const lines = (selector: string) =>
			[...container.querySelectorAll(`[data-hero] ${selector}`)].map((e) =>
				e.textContent!.replace(NBSP, ' ').trim()
			);
		const count = container
			.querySelector('[data-report-count]')!
			.textContent!.replace(NBSP, ' ')
			.replace(/\s+/g, ' ')
			.trim();
		return { labels: lines('dt'), values: lines('dd'), count };
	};
	const figures = {
		incomeCents: 289_250,
		expenseCents: 139_321,
		balanceCents: 149_929,
		transactionCount: 15,
		expenseAveragePerDayCents: 4_494,
		savingsRate: 0.518
	};

	it('leads with the balance and keeps the five other figures', async () => {
		const { labels, values, count } = await read({
			...figures,
			previousMonth: {
				month: 'novembre 2026',
				incomeDeltaCents: 4_250,
				expenseDeltaCents: 3_552,
				balanceDeltaCents: 698
			}
		});
		expect(labels).toEqual(['Solde', 'Revenus', 'Dépenses']);
		expect(values).toEqual([
			'1 499,29 €',
			"52 % d'épargne · +6,98 € vs novembre 2026",
			'2 892,50 €',
			'+42,50 €',
			'1 393,21 €',
			'+35,52 €'
		]);
		expect(count).toBe('15 transactions · 44,94 € de dépenses par jour');
	});

	it('leaves out what a period cannot say: no month to compare with, no income to save from', async () => {
		const { values, count } = await read({
			...figures,
			incomeCents: 0,
			balanceCents: -139_321,
			savingsRate: null,
			transactionCount: 1
		});
		expect(values).toEqual(['-1 393,21 €', '0,00 €', '1 393,21 €']);
		expect(count).toBe('1 transaction · 44,94 € de dépenses par jour');
	});
});

// #1670: another period moves the digits that changed.
describe('/reports headline figures', () => {
	it('moves the changed digits when the period changes', async () => {
		const withIncome = (incomeCents: number) => {
			const data = buildData(null);
			return { ...data, report: { ...data.report, incomeCents } } as PageData;
		};
		const { container, rerender } = await render(Page, { data: withIncome(250_000) });
		await rerender({ data: withIncome(270_000) });
		expect([...container.querySelectorAll('[data-rolling]')].map((e) => e.textContent)).toEqual([
			'7'
		]);
	});
});
