import { page, userEvent } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import ChartPeriods from './ChartPeriods.svelte';

const options = [
	{ value: 30, label: '1 month' },
	{ value: 90, label: '3 months' },
	{ value: 180, label: '6 months' }
];

describe('ChartPeriods.svelte', () => {
	it('is one tab stop on the chosen period, and the arrows choose', async () => {
		const onchoose = vi.fn();
		await render(ChartPeriods, { label: 'Length', options, value: 90, onchoose });
		await userEvent.tab();
		await expect.element(page.getByRole('radio', { name: '3 months' })).toHaveFocus();

		await userEvent.keyboard('{ArrowRight}');
		expect(onchoose).toHaveBeenLastCalledWith(180);
		await expect.element(page.getByRole('radio', { name: '6 months' })).toHaveFocus();
		await userEvent.keyboard('{ArrowRight}');
		expect(onchoose).toHaveBeenLastCalledWith(30);
	});

	it('leaves Alt and an arrow to the browser', async () => {
		const onchoose = vi.fn();
		await render(ChartPeriods, { label: 'Length', options, value: 90, onchoose });
		await userEvent.tab();
		await userEvent.keyboard('{Alt>}{ArrowLeft}{/Alt}');
		expect(onchoose).not.toHaveBeenCalled();
	});

	it('gives a finger 44 px and draws no pill', async () => {
		await render(ChartPeriods, { label: 'Length', options, value: 90, onchoose: vi.fn() });
		for (const radio of page.getByRole('radio').elements()) {
			const { width, height } = radio.getBoundingClientRect();
			expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
			expect(getComputedStyle(radio).backgroundColor).toBe('rgba(0, 0, 0, 0)');
		}
	});
});
