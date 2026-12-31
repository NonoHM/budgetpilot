import '../../../routes/layout.css';
import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { formatCents } from '$lib/domain/budget';
import type { CategoryAllocation } from '$lib/domain/allocation';
import { reportMonths } from '$lib/domain/incomeExpenseByMonth';
import { buildIncomeExpenseByMonth } from '$lib/testing/incomeExpenseByMonth';
import IncomeExpenseByMonthChart from './IncomeExpenseByMonthChart.svelte';

// #418. Tests run in `fr` (vitest.client.setup.ts pins the cookie).
function row(date: string, amountCents: number): CategoryAllocation {
	return {
		transactionId: date,
		date,
		category: 'Courses',
		amountCents,
		nature: amountCents > 0 ? 'income' : 'spending',
		kind: amountCents > 0 ? 'income' : 'expense',
		transferPaired: false,
		transferMarked: false
	};
}

const months = buildIncomeExpenseByMonth(
	[
		row('2025-11-02', 200_000),
		row('2025-11-20', -150_000),
		row('2025-12-02', 100_000),
		row('2025-12-15', -130_000),
		// In progress: counted in its bar and its row, never in the twelve-month sentence.
		row('2026-01-05', -999_00)
	],
	reportMonths('2026-01-15')
);

describe('IncomeExpenseByMonthChart', () => {
	// Separates « the sentence sums the twelve whole months » from « it also sums the month in progress ».
	it('states the twelve whole months, and how many of them spent beyond income', async () => {
		render(IncomeExpenseByMonthChart, { months });
		const figure = page.getByRole('figure');
		await expect.element(figure).toBeInTheDocument();
		const caption = figure.element().querySelector('figcaption');
		// Equality, not a substring: a doubled or truncated tail must fail. Whitespace is collapsed on
		// both sides because formatCents writes narrow no-break spaces.
		const collapse = (text: string) => text.replace(/\s+/g, ' ').trim();
		expect(collapse(caption?.textContent ?? '')).toBe(
			collapse(
				`12 mois complets : ${formatCents(300_000)} entrés, ${formatCents(280_000)} sortis. Mois où les dépenses dépassent les revenus : 1.`
			)
		);
	});

	// Separates « a month opens its own rows, every kind » from « a type filter that can disagree
	// with the bar » (contradiction pass 2026-11-27: `type` filters a column, the bar reads the kind).
	it('links each month to its own first and last day, with no type filter', async () => {
		render(IncomeExpenseByMonthChart, { months });
		const links = page.getByRole('link', { name: /novembre 2025/ });
		await expect
			.element(links.first())
			.toHaveAttribute('href', '/transactions?from=2025-11-01&to=2025-11-30');
	});

	// Separates « newest six, then all thirteen on request » from a list that drops or reorders months.
	it('lists the newest six months first, the one in progress marked, and all thirteen on request', async () => {
		render(IncomeExpenseByMonthChart, { months });
		const rows = () => [...document.querySelectorAll('[data-month-row]')];
		const collapse = (text: string | null) => (text ?? '').replace(/\s+/g, ' ').trim();
		await expect
			.element(page.getByRole('button', { name: 'Afficher tous les mois' }))
			.toBeInTheDocument();
		expect(rows().map((row) => row.getAttribute('data-month-row'))).toEqual([
			'2026-01',
			'2025-12',
			'2025-11',
			'2025-10',
			'2025-09',
			'2025-08'
		]);
		expect(
			collapse(rows()[0].querySelector('div')!.firstElementChild!.parentElement!.textContent)
		).toMatch(/^janvier 2026 · en cours /);
		await page.getByRole('button', { name: 'Afficher tous les mois' }).click();
		await expect.element(page.getByRole('button', { name: 'Afficher moins' })).toBeInTheDocument();
		expect(rows()).toHaveLength(13);
		expect(rows().at(-1)!.getAttribute('data-month-row')).toBe('2025-01');
	});

	// #1420. Separates « the chart draws the thirteen months the caption sums » from « a phone sees
	// only the last six », which hid the one month holding the money while the caption counted it.
	it('draws all thirteen months at 390 px, as at 1280', async () => {
		await page.viewport(390, 844);
		const onlyJune = buildIncomeExpenseByMonth(
			[row('2026-06-10', 252_430), row('2026-06-12', -36_735)],
			reportMonths('2026-12-02')
		);
		render(IncomeExpenseByMonthChart, { months: onlyJune });
		await expect.element(page.getByRole('figure')).toBeInTheDocument();
		const drawn = [...document.querySelectorAll('[data-month-flow]')].map((bar) =>
			bar.getAttribute('data-month-flow')
		);
		expect(drawn).toHaveLength(13);
		expect(drawn).toContain('2026-06');
		// Thirteen labels in 390 px: each must end before the next begins, or they read as one smear.
		const boxes = [...document.querySelectorAll('[data-month-flow] text')].map((label) =>
			label.getBoundingClientRect()
		);
		expect(boxes).toHaveLength(13);
		boxes.slice(1).forEach((box, index) => expect(box.left).toBeGreaterThan(boxes[index].right));
	});

	// #1420. Separates « each gridline names a distinct whole amount » from « a sub-unit step whose
	// labels all round to the same figure » (three « 0 € » on the axis).
	it('never repeats an axis amount when every bar is under three units', async () => {
		render(IncomeExpenseByMonthChart, {
			months: buildIncomeExpenseByMonth([row('2025-12-02', 150)], reportMonths('2026-01-15'))
		});
		await expect.element(page.getByRole('figure')).toBeInTheDocument();
		const labels = [...document.querySelectorAll('svg > text')].map((text) => text.textContent);
		expect(labels.length).toBeGreaterThan(1);
		expect(new Set(labels).size).toBe(labels.length);
	});

	it('says there is nothing to show when the thirteen months are empty', async () => {
		render(IncomeExpenseByMonthChart, {
			months: buildIncomeExpenseByMonth([], reportMonths('2026-01-15'))
		});
		await expect
			.element(page.getByText('Aucun revenu ni aucune dépense sur les 12 derniers mois.'))
			.toBeInTheDocument();
		expect(document.querySelectorAll('[data-month-row]')).toHaveLength(0);
	});

	// #1744: an axis amount past « 20 000 € » started left of the drawing, so its first digits were
	// cut: « 00 000 € » for 100 000 €. The floating card left the screen with ten digits.
	it.each([
		[390, 290_000, '1 000 €'],
		[390, 25_000_000, '100 000 €'],
		[390, 725_125_000_000, '5 Md €'],
		[1280, 25_000_000, '100 000 €'],
		[1280, 145_025_000, '1 M €']
	])('writes every axis amount whole at %i px (%i)', async (viewport, cents, label) => {
		await page.viewport(viewport, 844);
		const { container } = await render(IncomeExpenseByMonthChart, {
			months: buildIncomeExpenseByMonth([row('2025-12-02', cents)], reportMonths('2026-01-15'))
		});
		await document.fonts.ready;
		const axis = [...container.querySelectorAll<SVGTextElement>('svg > text')];
		expect(axis.map((text) => text.textContent?.replace(/\s+/g, ' ').trim())).toContain(label);
		const left = container.querySelector('svg')!.getBoundingClientRect().left;
		for (const text of axis)
			expect(text.getBoundingClientRect().left, text.textContent ?? '').toBeGreaterThanOrEqual(
				left
			);
	});

	it.each([
		[200_000, 1],
		[7_251_250_000_000, 2]
	])('holds a month row in a 320 px screen (%i)', async (cents, lines) => {
		await page.viewport(320, 844);
		const { container } = await render(IncomeExpenseByMonthChart, {
			months: buildIncomeExpenseByMonth(
				[row('2026-01-02', cents), row('2026-01-03', -cents / 4)],
				reportMonths('2026-01-15')
			)
		});
		(container as HTMLElement).style.width = '248px';
		await document.fonts.ready;
		const line = container.querySelector('[data-month-row="2026-01"]')!;
		const [detail, net] = [...line.children].map((child) => child.getBoundingClientRect());
		expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth);
		expect(net.right).toBeLessThanOrEqual(line.getBoundingClientRect().right + 0.5);
		expect(net.top >= detail.bottom - 1 ? 2 : 1).toBe(lines);
	});

	it('keeps the floating card on the chart for every month, with ten digits', async () => {
		await page.viewport(390, 844);
		const { container } = await render(IncomeExpenseByMonthChart, {
			months: buildIncomeExpenseByMonth(
				[row('2025-07-02', 725_125_000_000)],
				reportMonths('2026-01-15')
			)
		});
		(container as HTMLElement).style.width = '318px';
		await expect
			.poll(() => container.querySelector('svg')!.viewBox.baseVal.width)
			.toBeLessThanOrEqual(318);
		const chart = container.querySelector('svg')!.getBoundingClientRect();
		for (const month of container.querySelectorAll<SVGAElement>('[data-month-flow]')) {
			month.focus();
			await expect
				.poll(() => {
					const card = container.querySelector('.pointer-events-none')?.getBoundingClientRect();
					return !!card && card.left >= chart.left - 0.5 && card.right <= chart.right + 0.5;
				})
				.toBe(true);
		}
	});
});
