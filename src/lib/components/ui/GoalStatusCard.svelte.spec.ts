import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import GoalStatusCard from './GoalStatusCard.svelte';

const goal = {
	name: 'Vacances',
	currentAmountCents: 50_000,
	targetAmountCents: 100_000,
	progressPercent: 50,
	status: 'in_progress' as const
};

// #1295, owner: « comment modifier cet objectif ? » A card that opens its detail says so with a
// chevron at its right edge, the disclosure mark iOS and Material lists use for « tap to open ».
describe('GoalStatusCard opens like a list row', () => {
	it('shows a chevron when the card opens something', async () => {
		const { container } = await render(GoalStatusCard, { ...goal, onclick: () => {} });
		const chevron = container.querySelector('button svg[data-icon="chevron-right"]');
		expect(chevron?.getAttribute('aria-hidden')).toBe('true');
		expect(chevron?.checkVisibility()).toBe(true);
	});

	it('shows none when the card opens nothing', async () => {
		const { container } = await render(GoalStatusCard, goal);
		expect(container.querySelector('[data-icon="chevron-right"]')).toBeNull();
	});

	// #1744: in a 300 px card the remaining amount spilled out of it. It takes its own line instead,
	// and only then: an ordinary amount keeps the one-line layout.
	it.each([
		[
			'ordinary amounts on one line',
			{
				name: 'Voyage',
				currentAmountCents: 60000,
				targetAmountCents: 175000,
				progressPercent: 34,
				status: 'in_progress' as const,
				variant: 'plain' as const
			},
			1
		],
		[
			'very large amounts inside the card',
			{
				name: 'Voyage',
				currentAmountCents: 300000000000,
				targetAmountCents: 875000000000,
				progressPercent: 34,
				status: 'in_progress' as const,
				variant: 'plain' as const
			},
			2
		]
	])('holds %s', async (_, amounts, lines) => {
		const { container } = await render(GoalStatusCard, amounts);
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
