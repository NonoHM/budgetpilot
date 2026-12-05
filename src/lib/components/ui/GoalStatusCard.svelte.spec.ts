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
		const chevron = container.querySelector('button svg[data-chevron]');
		expect(chevron?.getAttribute('aria-hidden')).toBe('true');
		expect(chevron?.checkVisibility()).toBe(true);
	});

	it('shows none when the card opens nothing', async () => {
		const { container } = await render(GoalStatusCard, goal);
		expect(container.querySelector('[data-chevron]')).toBeNull();
	});
});
