import { page, userEvent } from 'vitest/browser';
import { createRawSnippet } from 'svelte';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import ListCard from './ListCard.svelte';

function rawSnippet(html: string) {
	return createRawSnippet(() => ({ render: () => html }));
}

describe('ListCard.svelte', () => {
	it('announces the active card, not only tints it', async () => {
		expect.assertions(2);
		const { container } = await render(ListCard, {
			children: rawSnippet('<span>Row content</span>'),
			href: '/transactions?selected=tx-1',
			active: true
		});

		// The tint alone shipped first, so the desktop table announced its selected row while the
		// mobile list said nothing at all. Both halves are asserted here, on one component, so a
		// future change cannot keep the visual and drop the semantic.
		expect(container.querySelector('a')?.getAttribute('aria-current')).toBe('true');
		expect(container.querySelector('div')?.className).toContain('bg-zinc-50');
	});

	it('leaves an inactive card unannounced', async () => {
		expect.assertions(1);
		const { container } = await render(ListCard, {
			children: rawSnippet('<span>Row content</span>'),
			href: '/transactions?selected=tx-2'
		});

		// Absent, not `aria-current="false"`: the attribute would then be on every row in the list,
		// and a screen reader reading a list of thirty "not current" rows is worse than silence.
		expect(container.querySelector('a')?.getAttribute('aria-current')).toBeNull();
	});

	// The owner's ruling on #1295: a card's row actions live in one « ⋮ » at its top right, never in
	// a full-width « ··· » band under the card that cut it in two.
	it('puts its actions in one « ⋮ » menu at the top right, with no band under the card', async () => {
		let deleted = 0;
		const { container } = await render(ListCard, {
			children: rawSnippet('<span>Row content</span>'),
			menuLabel: 'Actions pour Courses',
			menuItems: [{ label: 'Supprimer', danger: true, onSelect: () => deleted++ }]
		});

		const card = container.firstElementChild!.getBoundingClientRect();
		const trigger = page.getByRole('button', { name: 'Actions pour Courses' });
		const box = trigger.element().getBoundingClientRect();
		expect(card.right - box.right).toBeLessThan(16);
		expect(box.top - card.top).toBeLessThan(16);
		expect(container.querySelectorAll('button')).toHaveLength(1);
		expect(container.textContent).not.toContain('···');

		await userEvent.click(trigger);
		const items = page.getByRole('menuitem').elements();
		expect(items.map((item) => item.textContent?.trim())).toEqual(['Supprimer']);
		await userEvent.click(page.getByRole('menuitem', { name: 'Supprimer' }));
		expect(deleted).toBe(1);
	});

	it('keeps the menu out of the link when the card navigates (axe nested-interactive)', async () => {
		const { container } = await render(ListCard, {
			children: rawSnippet('<span>Row content</span>'),
			href: '/budgets?selected=b-1',
			menuLabel: 'Actions pour Courses',
			menuItems: [{ label: 'Supprimer', danger: true, onSelect: () => {} }]
		});
		expect(container.querySelector('a button')).toBeNull();
		expect(container.querySelectorAll('button')).toHaveLength(1);
	});
});
