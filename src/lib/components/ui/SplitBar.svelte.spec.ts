import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import SplitBar from './SplitBar.svelte';

const widths = () => {
	const bar = document.querySelector<HTMLElement>('[data-split]')!;
	return [bar, ...bar.children].map((part) => Math.round(part.getBoundingClientRect().width));
};

describe('SplitBar', () => {
	it('gives each part its share, and the bar its share of the widest', async () => {
		const screen = await render(SplitBar, { kept: 60, cost: 40, of: 200 });
		screen.container.style.width = '400px';
		const [bar, , cost] = widths();
		expect(bar).toBe(200);
		expect(cost).toBe(80);
	});

	it('still shows a cost under 1 %, and none when there is none', async () => {
		const screen = await render(SplitBar, { kept: 100_000, cost: 1 });
		screen.container.style.width = '400px';
		expect(widths()[2]).toBe(4);
		await screen.rerender({ kept: 100, cost: 0 });
		expect(widths()).toHaveLength(2);
	});

	it('is an image with its words, or decoration beside them', async () => {
		const screen = await render(SplitBar, { kept: 1, cost: 1, label: '1 and 1' });
		await expect.element(page.getByRole('img', { name: '1 and 1' })).toBeInTheDocument();
		await screen.rerender({ kept: 1, cost: 1, label: undefined });
		expect(document.querySelector('[data-split]')?.getAttribute('aria-hidden')).toBe('true');
	});
});
