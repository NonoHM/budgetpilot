import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import NetWorthChart from './NetWorthChart.svelte';
import '../../../routes/layout.css';

/**
 * #204: the chart announced a time on a snapshot that carries none.
 *
 * **The issue's stated mechanism is wrong and the correction matters, because it changes what the
 * fix has to be.** It reads « the 14:00 is UTC midnight rendered in local time ». Midnight UTC on
 * 1 May renders as 02:00 **AM** in Europe/Paris; the string the issue itself measured is
 * « May 1, 2026, 02:00 PM ». That is **noon** UTC — and noon UTC is exactly what
 * `parseAsOfDate` writes (`net-worth/service.ts:373`, `new Date(\`${raw}T12:00:00.000Z\`)`) for a
 * backdated snapshot whose input is a plain `YYYY-MM-DD`. So the 14:00 is a **sentinel meaning
 * "no time"**, not a timezone artefact.
 *
 * **And `capturedAt` is genuinely mixed.** A snapshot saved without a date gets `new Date()`
 * (`service.ts:355`) and a synced one gets the provider's instant
 * (`recordSyncedBalance`) — both real moments. So there is no test that separates
 * "fabricated time" from "real time" at render, and any conditional on the sentinel instant is a
 * magic-value check that goes wrong the day the sentinel moves.
 *
 * The chart therefore renders the DAY at every one of its four sites. The unit of this screen is
 * the day: the axis labels are already date-only, and a time that is invented on a backdated
 * snapshot and true on an immediate one, with nothing distinguishing them, cannot be read as true
 * by anyone.
 *
 * **The issue is also wrong that only screen-reader users see it.** `formatFullDate` fed the
 * sr-only table, the point `aria-label`, the SVG `<title>` AND the visible hover tooltip.
 *
 * The assertions below are timezone-independent on purpose — they assert the ABSENCE of a clock
 * time rather than a particular rendered string, so the runner's offset cannot decide the verdict.
 */
const CLOCK_TIME = /\d{1,2}:\d{2}/;

const SERIES = [
	// Noon UTC: the backdating sentinel, which is the case that is provably a fabricated time.
	{ capturedAt: '2026-05-01T12:00:00.000Z', totalCents: 150_000 },
	// A real moment, from the "save a balance now" path. Rendered the same way, deliberately.
	{ capturedAt: '2026-06-15T09:37:12.000Z', totalCents: 175_000 }
];

describe('NetWorthChart.svelte — the accessible table announces a day, not a time (#204)', () => {
	it('renders no clock time anywhere in the screen-reader table', async () => {
		await render(NetWorthChart, { series: SERIES });

		const table = page.getByRole('table').element();
		expect(table.textContent ?? '').not.toMatch(CLOCK_TIME);
	});

	it('the control: the table still names both days, so the assertion above is not vacuous', async () => {
		// Without this, deleting the table entirely would pass the test above. The absence
		// assertion needs an absolute figure beside it.
		await render(NetWorthChart, { series: SERIES });

		const rows = page.getByRole('row').elements();
		expect(rows.length).toBe(2);
	});

	it('renders no clock time in the point aria-label either, which is the same string', async () => {
		await render(NetWorthChart, { series: SERIES });

		const labels = page
			.getByRole('button')
			.elements()
			.map((element) => element.getAttribute('aria-label') ?? '');
		expect(labels.length).toBe(2);
		expect(labels.join(' | ')).not.toMatch(CLOCK_TIME);
	});
});

describe('NetWorthChart.svelte at 390 (#1295)', () => {
	const FOUR = [
		{ capturedAt: '2026-09-01T12:00:00.000Z', totalCents: 620_000 },
		{ capturedAt: '2026-10-01T12:00:00.000Z', totalCents: 780_000 },
		{ capturedAt: '2026-11-01T12:00:00.000Z', totalCents: 940_000 },
		{ capturedAt: '2026-12-04T12:00:00.000Z', totalCents: 1_025_000 }
	];

	// Trade Republic and Robinhood give the curve most of the phone's width and height, with no
	// extremum labels on it; ours drew 84 px tall at 390 under a Max and a Min.
	it('draws the curve at least 200 px tall, with no Max or Min written on it', async () => {
		await page.viewport(390, 844);
		const { container } = await render(NetWorthChart, { series: FOUR });
		expect(container.querySelector('svg')!.getBoundingClientRect().height).toBeGreaterThanOrEqual(
			200
		);
		const extrema = [...container.querySelectorAll('*')].filter(
			(el) => el.children.length === 0 && /^(Max|Min) /.test(el.textContent?.trim() ?? '')
		);
		expect(extrema).toHaveLength(0);
	});

	it('gives each point a target at least 24 px wide and tall (WCAG 2.2 target size)', async () => {
		await page.viewport(390, 844);
		await render(NetWorthChart, { series: FOUR });
		const targets = page.getByRole('button').elements();
		expect(targets.length).toBe(4);
		for (const target of targets) {
			const box = target.getBoundingClientRect();
			expect(box.width).toBeGreaterThanOrEqual(24);
			expect(box.height).toBeGreaterThanOrEqual(24);
		}
	});

	it('puts no button inside an image (axe nested-interactive)', async () => {
		const { container } = await render(NetWorthChart, { series: FOUR });
		expect(container.querySelector('[role="img"] [role="button"]')).toBeNull();
		expect(container.querySelectorAll('[role="button"]').length).toBe(4);
	});
});

describe('NetWorthChart.svelte periods, change and touch (#1295)', () => {
	// Two years of month-start snapshots, the last on 2026-12-01: every period drops some points.
	const LONG = Array.from({ length: 25 }, (_, i) => {
		const month = new Date(Date.UTC(2024, 11 + i, 1));
		return { capturedAt: month.toISOString(), totalCents: 100_000 + i * 10_000 };
	});

	const points = () =>
		page
			.getByRole('button')
			.elements()
			.filter((b) => b.hasAttribute('data-net-worth-point'));

	it('offers only the periods that shorten the history, and « Tout » by default', async () => {
		await render(NetWorthChart, { series: LONG });
		const radios = page.getByRole('radio').elements();
		expect(radios.map((r) => r.textContent?.trim())).toEqual(['1M', '3M', '6M', '1A', 'Tout']);
		expect(radios.find((r) => r.getAttribute('aria-checked') === 'true')?.textContent?.trim()).toBe(
			'Tout'
		);
		expect(points()).toHaveLength(25);

		const short = await render(NetWorthChart, { series: SERIES });
		expect(short.container.querySelectorAll('[role="radio"]')).toHaveLength(0);
	});

	it('keeps the points of the chosen period, counted back from the last one', async () => {
		await render(NetWorthChart, { series: LONG });
		await page.getByRole('radio', { name: '3M' }).click();
		// 2026-09-01 through 2026-12-01.
		expect(points()).toHaveLength(4);
		await page.getByRole('radio', { name: '1A' }).click();
		expect(points()).toHaveLength(13);
	});

	it('says how much the total moved over the period shown', async () => {
		const { container } = await render(NetWorthChart, { series: LONG });
		await page.getByRole('radio', { name: '3M' }).click();
		const change = container.querySelector('[data-net-worth-change]');
		// 2026-09-01 holds 310 000 cents and 2026-12-01 340 000: +30 000, +9,7 %.
		// The period's start replaces the date axis: one line says how much and since when.
		expect(change?.textContent?.replace(/[\s\u202f\u00a0]+/g, ' ').trim()).toBe(
			'+300,00 € (+9,7 %) depuis le 1 sept. 2026'
		);
	});

	it('puts the periods under the curve, where the thumb is', async () => {
		const { container } = await render(NetWorthChart, { series: LONG });
		const svg = container.querySelector('svg')!.getBoundingClientRect();
		const group = container.querySelector('[role="radiogroup"]')!.getBoundingClientRect();
		expect(group.top).toBeGreaterThanOrEqual(svg.bottom);
	});

	it('reads a touched point in the line above the curve, never in a card over it', async () => {
		const { container } = await render(NetWorthChart, { series: LONG });
		const svg = container.querySelector('svg')!;
		const box = svg.getBoundingClientRect();
		svg.dispatchEvent(
			new PointerEvent('pointermove', {
				bubbles: true,
				pointerType: 'touch',
				clientX: box.right - 1,
				clientY: box.top + box.height / 2
			})
		);
		await expect.poll(() => container.querySelector('[data-net-worth-card]')).not.toBeNull();
		const card = container.querySelector('[data-net-worth-card]')!;
		expect(card.getBoundingClientRect().bottom).toBeLessThanOrEqual(box.top);
		expect(card.textContent?.replace(/[\s\u202f\u00a0]+/g, ' ').trim()).toBe(
			'3 400,00 € · 1 déc. 2026'
		);
	});

	it('follows a finger dragged across the chart', async () => {
		const { container } = await render(NetWorthChart, { series: LONG });
		const svg = container.querySelector('svg')!;
		const box = svg.getBoundingClientRect();
		svg.dispatchEvent(
			new PointerEvent('pointermove', {
				bubbles: true,
				pointerType: 'touch',
				clientX: box.left + 1,
				clientY: box.top + box.height / 2
			})
		);
		// The value card, not the screen-reader table, which lists every value all the time.
		await expect
			.poll(() => container.querySelector('[data-net-worth-card]')?.textContent ?? '')
			.toMatch(/1[\s\u202f\u00a0]000,00/);
	});
});

describe('NetWorthChart.svelte draws one point per day (#1295)', () => {
	// Two snapshots on the same day drew a vertical tail at the curve's end: the chart's unit is
	// the day (#204), so the day's last snapshot is its value.
	it('keeps the last snapshot of a day and drops the earlier one', async () => {
		const { container } = await render(NetWorthChart, {
			series: [
				{ capturedAt: '2026-11-01T12:00:00.000Z', totalCents: 100_000 },
				{ capturedAt: '2026-12-01T09:00:00.000Z', totalCents: 150_000 },
				{ capturedAt: '2026-12-01T18:00:00.000Z', totalCents: 160_000 }
			]
		});
		const points = page
			.getByRole('button')
			.elements()
			.filter((b) => b.hasAttribute('data-net-worth-point'));
		expect(points).toHaveLength(2);
		expect(
			container
				.querySelector('[data-net-worth-change]')
				?.textContent?.replace(/[\s\u202f\u00a0]+/g, ' ')
				.trim()
		).toBe('+600,00 € (+60,0 %) depuis le 1 nov. 2026');
	});
});

describe('NetWorthChart.svelte period chips sit together (#1295)', () => {
	it('starts the chips at the left edge at 390, never spread apart', async () => {
		await page.viewport(390, 844);
		const { container } = await render(NetWorthChart, {
			series: Array.from({ length: 25 }, (_, i) => ({
				capturedAt: new Date(Date.UTC(2024, 11 + i, 1)).toISOString(),
				totalCents: 100_000 + i * 10_000
			}))
		});
		const chips = [...container.querySelectorAll('[role="radio"]')].map((r) =>
			r.getBoundingClientRect()
		);
		const last = chips[chips.length - 1];
		const beforeLast = chips[chips.length - 2];
		expect(last.left - beforeLast.right).toBeLessThan(16);
	});
});

describe('NetWorthChart.svelte periods read as words, not pills (#1295)', () => {
	// Trade Republic's period row: the chosen period is in ink, the others grey, no background.
	// Separates a pill (a filled chosen chip) from a word row; the weight keeps the state
	// readable without colour alone (WCAG 2.2 1.4.1).
	it('marks the chosen period by ink and weight, with no background on any period', async () => {
		const { container } = await render(NetWorthChart, {
			series: Array.from({ length: 25 }, (_, i) => ({
				capturedAt: new Date(Date.UTC(2024, 11 + i, 1)).toISOString(),
				totalCents: 100_000 + i * 10_000
			}))
		});
		const radios = [...container.querySelectorAll<HTMLElement>('[role="radio"]')];
		expect(radios.length).toBeGreaterThan(1);
		for (const r of radios) expect(getComputedStyle(r).backgroundColor).toBe('rgba(0, 0, 0, 0)');
		const chosen = radios.find((r) => r.getAttribute('aria-checked') === 'true')!;
		const other = radios.find((r) => r.getAttribute('aria-checked') === 'false')!;
		expect(Number(getComputedStyle(chosen).fontWeight)).toBeGreaterThan(
			Number(getComputedStyle(other).fontWeight)
		);
		expect(getComputedStyle(chosen).color).not.toBe(getComputedStyle(other).color);
	});
});

describe('NetWorthChart.svelte hands the point being read to the headline (#1295)', () => {
	// Trade Republic: dragging across the curve changes the big figure, and the line under it
	// gives the date. Separates a chart that keeps the value to itself from one that reports it.
	const SERIES = Array.from({ length: 25 }, (_, i) => ({
		capturedAt: new Date(Date.UTC(2024, 11 + i, 1)).toISOString(),
		totalCents: 100_000 + i * 10_000
	}));

	function touch(svg: SVGSVGElement, x: number) {
		const box = svg.getBoundingClientRect();
		svg.dispatchEvent(
			new PointerEvent('pointermove', {
				bubbles: true,
				pointerType: 'touch',
				clientX: x,
				clientY: box.top + box.height / 2
			})
		);
	}

	it('reports the touched point, then null once it is dismissed', async () => {
		const readings: ({ totalCents: number; capturedAt: string } | null)[] = [];
		const { container } = await render(NetWorthChart, {
			series: SERIES,
			onreading: (point: { totalCents: number; capturedAt: string } | null) =>
				readings.push(point && { totalCents: point.totalCents, capturedAt: point.capturedAt })
		});
		const svg = container.querySelector('svg')!;
		touch(svg, svg.getBoundingClientRect().left + 1);
		await expect.poll(() => readings.at(-1)?.totalCents).toBe(100_000);
		expect(readings.at(-1)?.capturedAt).toBe(SERIES[0].capturedAt);
		document.body.click();
		await expect.poll(() => readings.at(-1)).toBeNull();
	});

	it('shows only the date above the curve, the value going to assistive tech', async () => {
		const { container } = await render(NetWorthChart, { series: SERIES });
		const svg = container.querySelector('svg')!;
		touch(svg, svg.getBoundingClientRect().right - 1);
		await expect.poll(() => container.querySelector('[data-net-worth-card]')).not.toBeNull();
		const card = container.querySelector<HTMLElement>('[data-net-worth-card]')!;
		// innerText still reads a visually hidden span, so the seen text is the card minus it.
		const seen = card.cloneNode(true) as HTMLElement;
		seen.querySelectorAll('.sr-only').forEach((hidden) => hidden.remove());
		expect(seen.textContent?.replace(/[\s\u202f\u00a0]+/g, ' ').trim()).toBe('1 déc. 2026');
		expect(card.textContent?.replace(/[\s\u202f\u00a0]+/g, ' ').trim()).toBe(
			'3 400,00 € · 1 déc. 2026'
		);
	});
});

// #2016
it('moves the curve, its fill and its dot to another period, and nothing that is read', async () => {
	// Longer than a year, so that shorter periods are offered. The low end is cut by the shorter one.
	const series = [
		{ capturedAt: '2025-01-01T12:00:00.000Z', totalCents: 120_000 },
		{ capturedAt: '2026-05-25T12:00:00.000Z', totalCents: 180_000 },
		...SERIES.slice(1)
	];
	const { container } = await render(NetWorthChart, { series });
	const paths = () => [...container.querySelectorAll('svg path')].map((p) => p.getAttribute('d'));
	const before = paths();
	await page.getByRole('radio').first().click({ timeout: 3000 });
	// The columns are at their new place at once.
	const columns = container.querySelectorAll('[data-net-worth-point]').length;
	expect(columns).toBeLessThan(series.length);
	const [fill, line] = paths();
	await expect.poll(() => paths()[1]).not.toBe(line);
	expect(paths()[0]).not.toBe(fill);
	expect(before).toHaveLength(2);
	await expect.poll(() => paths()[1]!.split(' ').length, { timeout: 3000 }).toBe(columns);
});
