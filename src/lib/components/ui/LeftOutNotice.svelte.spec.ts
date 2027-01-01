import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import LeftOutNotice from './LeftOutNotice.svelte';
import '../../../routes/layout.css';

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

	// WCAG 2.5.8 exempts a link inside a sentence, a thumb does not (#1529). Needs the real styles.
	it('gives its link the height of a thumb without moving the line', async () => {
		const { container } = await render(LeftOutNotice, {
			leftOut: { count: 1, currencies: ['GBP'] }
		});
		const link = container.querySelector('a')!;
		link.style.whiteSpace = 'nowrap';
		const line = link.parentElement!.getBoundingClientRect().height;
		expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(36);
		link.style.padding = '0';
		expect(link.parentElement!.getBoundingClientRect().height).toBe(line);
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
	// Nothing to act on when every row converted, so no link (impeccable critique, progressive
	// disclosure): the link sits where a missing rate is the reader's next step.
	it('marks converted rows with ≈, with no link', async () => {
		const { container } = await render(LeftOutNotice, {
			leftOut: { count: 0, currencies: [] },
			converted: { count: 2, currencies: ['GBP'] }
		});
		expect(container.querySelector('[data-testid="converted-notice"]')?.textContent?.trim()).toBe(
			'≈ 2 éléments en GBP sont convertis au taux de leur date.'
		);
		expect(container.querySelector('a')).toBeNull();
	});

	// The link closes the left-out sentence, inline, so it is a link in text (WCAG 2.2 2.5.8
	// inline exception) rather than a 24 px target on a line of its own.
	it('links to the rates inside the left-out sentence', async () => {
		const { container } = await render(LeftOutNotice, {
			leftOut: { count: 1, currencies: ['USD'] },
			converted: { count: 1, currencies: ['GBP'] }
		});
		const link = container.querySelector('a[href="/settings/exchange-rates"]');
		expect(link?.textContent?.trim()).toBe('Taux de change');
		expect(link?.parentElement?.tagName).toBe('P');
		expect(
			link?.parentElement?.contains(container.querySelector('[data-testid="left-out-notice"]'))
		).toBe(true);
	});

	it('shows no link when nothing is foreign', async () => {
		const { container } = await render(LeftOutNotice, {
			leftOut: { count: 0, currencies: [] },
			converted: { count: 0, currencies: [] }
		});
		expect(container.querySelector('a')).toBeNull();
	});
});

/**
 * #1481: when nothing was counted, the notice IS the figure. It leads in place of the zeros, at the
 * size of body text, and names the base the rows sit outside of.
 */
describe('LeftOutNotice.svelte, leading', () => {
	it('names the base, at body size, and keeps the rates link', async () => {
		const { container } = await render(LeftOutNotice, {
			leftOut: { count: 3, currencies: ['EUR'] },
			lead: 'JPY'
		});
		const notice = container.querySelector('[data-testid="left-out-notice"]');
		expect(notice?.textContent?.trim()).toBe('3 éléments en EUR, hors de vos totaux en JPY.');
		expect(container.querySelector('a[href="/settings/exchange-rates"]')).not.toBeNull();
		// Separates the leading size from the footnote size (text-xs, the size #1481 was about).
		const wrapper = notice?.parentElement?.parentElement as HTMLElement;
		expect(wrapper.className).toMatch(/\btext-sm\b/);
		expect(wrapper.className).not.toMatch(/\btext-xs\b/);
	});

	it('says one item in the singular', async () => {
		const { container } = await render(LeftOutNotice, {
			leftOut: { count: 1, currencies: ['USD'] },
			lead: 'EUR'
		});
		expect(container.querySelector('[data-testid="left-out-notice"]')?.textContent?.trim()).toBe(
			'1 élément en USD, hors de vos totaux en EUR.'
		);
	});

	// A comma-joined list before « hors de » read as a broken list (owner review): the codes join
	// as a conjunction in the reader's language. Separates « joined with a comma » from « et »/« and ».
	it('joins two currencies as a conjunction, in French', async () => {
		const { container } = await render(LeftOutNotice, {
			leftOut: { count: 4, currencies: ['EUR', 'USD'] },
			lead: 'JPY'
		});
		expect(container.querySelector('[data-testid="left-out-notice"]')?.textContent?.trim()).toBe(
			'4 éléments en EUR et USD, hors de vos totaux en JPY.'
		);
	});

	it('joins two currencies as a conjunction, in English', async () => {
		document.cookie = 'PARAGLIDE_LOCALE=en; path=/';
		try {
			const { container } = await render(LeftOutNotice, {
				leftOut: { count: 4, currencies: ['EUR', 'USD'] },
				lead: 'JPY'
			});
			expect(container.querySelector('[data-testid="left-out-notice"]')?.textContent?.trim()).toBe(
				'4 items in EUR and USD, outside your JPY totals.'
			);
		} finally {
			document.cookie = 'PARAGLIDE_LOCALE=fr; path=/';
		}
	});
});
