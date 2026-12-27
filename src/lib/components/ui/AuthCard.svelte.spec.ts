import { createRawSnippet } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import AuthCard from './AuthCard.svelte';
import '../../../routes/layout.css';

const children = createRawSnippet(() => ({ render: () => '<button>Se connecter</button>' }));

const shown = (elements: Iterable<Element>) =>
	[...elements].filter((element) => element.getClientRects().length > 0);

/** The drawing of the ribbon, not the hover transitions, which exist only once hovered. */
const drawing = () => document.getAnimations().filter((a) => a instanceof CSSAnimation);

afterEach(async () => {
	vi.restoreAllMocks();
	await page.viewport(414, 896);
});

describe('AuthCard', () => {
	it('puts the panel beside the form on a wide screen', async () => {
		await page.viewport(1280, 800);
		const { container } = await render(AuthCard, { children });

		const panel = container.querySelector('[data-panel]')!.getBoundingClientRect();
		const button = page.getByRole('button').element().getBoundingClientRect();
		expect(panel.width).toBeGreaterThan(400);
		expect(button.left).toBeGreaterThan(panel.right);
	});

	it('shows the form alone on a phone', async () => {
		await page.viewport(390, 844);
		const { container } = await render(AuthCard, { children });

		expect(container.querySelector('[data-panel]')!.getClientRects()).toHaveLength(0);
		await expect.element(page.getByRole('button')).toBeInViewport({ ratio: 1 });
	});

	// Two lockups are in the page, one per width: separates « swapped » from « both » and « neither ».
	it.each([390, 1280])('shows the name once at %i px', async (width) => {
		await page.viewport(width, 800);
		const { container } = await render(AuthCard, { children });

		expect(container.querySelectorAll('a')).toHaveLength(2);
		expect(shown(container.querySelectorAll('a'))).toHaveLength(1);
	});

	it('hides the ribbon from assistive technology', async () => {
		const { container } = await render(AuthCard, { children });

		expect(container.querySelector('[data-panel] svg')!.getAttribute('aria-hidden')).toBe('true');
	});

	it('stays still unless asked', async () => {
		await page.viewport(1280, 800);
		await render(AuthCard, { children });

		expect(drawing()).toHaveLength(0);
	});

	// WCAG 2.2.2: a movement that starts by itself and lasts over five seconds needs a pause control.
	it('draws the ribbon once, in under five seconds', async () => {
		await page.viewport(1280, 800);
		await render(AuthCard, { children, play: true });

		expect(drawing()).toHaveLength(1);
		expect(drawing()[0].effect!.getComputedTiming().endTime).toBeLessThan(5000);
	});
});
