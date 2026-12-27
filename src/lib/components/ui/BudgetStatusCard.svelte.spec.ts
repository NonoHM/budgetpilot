import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import BudgetStatusCard from './BudgetStatusCard.svelte';

describe('BudgetStatusCard.svelte', () => {
	it('hides the status badge by default when variant is plain', async () => {
		await render(BudgetStatusCard, {
			categoryLabel: 'Alimentation',
			spentCents: 1000,
			limitCents: 25000,
			variant: 'plain'
		});

		await expect.element(page.getByText('Alimentation')).toBeInTheDocument();
		expect(page.getByText('OK', { exact: true }).elements().length).toBe(0);
	});

	it('shows the status badge when variant is plain but showBadge is explicitly set', async () => {
		await render(BudgetStatusCard, {
			categoryLabel: 'Alimentation',
			spentCents: 1000,
			limitCents: 25000,
			variant: 'plain',
			showBadge: true
		});

		await expect.element(page.getByText('OK', { exact: true })).toBeInTheDocument();
	});

	it('shows the status badge by default when variant is card', async () => {
		await render(BudgetStatusCard, {
			categoryLabel: 'Alimentation',
			spentCents: 1000,
			limitCents: 25000
		});

		await expect.element(page.getByText('OK', { exact: true })).toBeInTheDocument();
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
