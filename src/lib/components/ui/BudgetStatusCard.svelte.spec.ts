import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import BudgetStatusCard from './BudgetStatusCard.svelte';

describe('BudgetStatusCard.svelte', () => {
	const read = async (spentCents: number, limitCents: number) => {
		const { container } = await render(BudgetStatusCard, {
			categoryLabel: 'Alimentation',
			spentCents,
			limitCents,
			variant: 'lead'
		});
		return [...container.querySelectorAll('p')].map((e) =>
			e.textContent!.replace(/\s+/g, ' ').trim()
		);
	};

	it('leads with what is left, or with how far over', async () => {
		expect(await read(14_922, 30_000)).toEqual([
			'150,78 € restants',
			'149,22 € dépensés sur 300,00 €'
		]);
		expect(await read(11_550, 8_000)).toEqual(['35,50 € en trop', '115,50 € dépensés sur 80,00 €']);
	});

	it.each([
		[7_999, 'under 80 %', 0],
		[8_000, 'at 80 %', 1],
		[9_999, 'a cent left', 1],
		[10_000, 'at the limit: « Épuisé »', 0],
		[10_001, 'over: the figure says it', 0]
	])('at %i of 10000 (%s), « Proche limite » shows %i time', async (spentCents, _, times) => {
		await read(spentCents, 10_000);
		expect(page.getByText('Proche limite').elements()).toHaveLength(times);
		expect(page.getByText('Épuisé').elements()).toHaveLength(spentCents === 10_000 ? 1 : 0);
	});

	it('keeps the short row free of any badge', async () => {
		await render(BudgetStatusCard, {
			categoryLabel: 'Alimentation',
			spentCents: 9_000,
			limitCents: 10_000
		});
		expect(page.getByText('Proche limite').elements()).toHaveLength(0);
	});

	it('holds a very large amount left inside a 200 px card, at 12 px or more', async () => {
		const { container } = await render(BudgetStatusCard, {
			categoryLabel: 'Logement',
			spentCents: 0,
			limitCents: 725_125_000_000_000,
			variant: 'lead'
		});
		(container as HTMLElement).style.width = '200px';
		await document.fonts.ready;
		const left = container.querySelector('[data-left]')!;
		const range = document.createRange();
		range.selectNodeContents(left);
		expect(range.getBoundingClientRect().right).toBeLessThanOrEqual(
			container.getBoundingClientRect().right + 0.5
		);
		expect(parseFloat(getComputedStyle(left).fontSize)).toBeGreaterThanOrEqual(11.99);
	});

	// #1744: in a 300 px card the remaining amount spilled out of it. It takes its own line instead,
	// and only then: an ordinary amount keeps the one-line layout.
	it.each([
		[
			'ordinary amounts on one line',
			{
				categoryLabel: 'Logement',
				spentCents: 62537,
				limitCents: 65000,
				variant: 'plain' as const
			},
			1
		],
		[
			'very large amounts inside the card',
			{
				categoryLabel: 'Logement',
				spentCents: 312687500000,
				limitCents: 325000000000,
				variant: 'plain' as const
			},
			2
		]
	])('holds %s', async (_, amounts, lines) => {
		const { container } = await render(BudgetStatusCard, amounts);
		(container as HTMLElement).style.width = '300px';
		await document.fonts.ready;
		const row = container.querySelector<HTMLElement>('[data-amounts]')!;
		const texts = [...row.children].map((child) => {
			const range = document.createRange();
			range.selectNodeContents(child);
			return range.getBoundingClientRect();
		});
		for (const text of texts)
			expect(text.right).toBeLessThanOrEqual(row.getBoundingClientRect().right + 0.5);
		expect(texts[1].top >= texts[0].bottom - 1 ? 2 : 1).toBe(lines);
	});
});
