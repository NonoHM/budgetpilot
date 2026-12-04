import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import LeftOutNotice from './LeftOutNotice.svelte';

/**
 * #313: a total adds one currency; the rows in any other currency are left out and COUNTED, so
 * the reader sees that a figure is partial instead of a number that looks exactly like a true one.
 * Component tests render in French, the locale this suite's setup selects.
 */
describe('LeftOutNotice.svelte', () => {
	it('renders nothing when nothing was left out', async () => {
		const { container } = await render(LeftOutNotice, {
			leftOut: { count: 0, currencies: [] }
		});
		expect(container.querySelector('[data-testid="left-out-notice"]')).toBeNull();
	});

	it('counts one item and names its currency', async () => {
		const { container } = await render(LeftOutNotice, {
			leftOut: { count: 1, currencies: ['GBP'] }
		});
		expect(container.querySelector('[data-testid="left-out-notice"]')?.textContent?.trim()).toBe(
			"1 élément en GBP n'est pas compté dans ces totaux."
		);
	});

	it('counts several items and names every currency', async () => {
		const { container } = await render(LeftOutNotice, {
			leftOut: { count: 3, currencies: ['GBP', 'USD'] }
		});
		expect(container.querySelector('[data-testid="left-out-notice"]')?.textContent?.trim()).toBe(
			'3 éléments en GBP, USD ne sont pas comptés dans ces totaux.'
		);
	});

	// #1453: a figure that holds a converted amount says so, under the figure, marked « ≈ ».
	it('marks converted rows with ≈ and links to the rates', async () => {
		const { container } = await render(LeftOutNotice, {
			leftOut: { count: 0, currencies: [] },
			converted: { count: 2, currencies: ['GBP'] }
		});
		expect(container.querySelector('[data-testid="converted-notice"]')?.textContent?.trim()).toBe(
			'≈ 2 éléments en GBP sont convertis au taux de leur date.'
		);
		expect(container.querySelector('a[href="/settings/exchange-rates"]')?.textContent?.trim()).toBe(
			'Taux de change'
		);
	});

	it('shows no link when nothing is foreign', async () => {
		const { container } = await render(LeftOutNotice, {
			leftOut: { count: 0, currencies: [] },
			converted: { count: 0, currencies: [] }
		});
		expect(container.querySelector('a')).toBeNull();
	});
});
