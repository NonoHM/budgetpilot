import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import RollingAmount from './RollingAmount.svelte';

const moving = (root: HTMLElement) =>
	[...root.querySelectorAll('[data-rolling]')].map((e) => e.textContent).join('');

describe('RollingAmount', () => {
	afterEach(() => vi.restoreAllMocks());

	it('shows the first amount at rest: nothing ever counts up from zero', async () => {
		const { container } = await render(RollingAmount, { cents: 285000, text: '2 850,00 €' });
		expect(container.textContent).toBe('2 850,00 €');
		expect(moving(container)).toBe('');
	});

	// Separates « the changed digits move » from « the whole amount moves », and the amount read
	// halfway from any figure that is not the new one.
	it('reads the new amount at once and moves only the digits that changed', async () => {
		const { container, rerender } = await render(RollingAmount, {
			cents: 285000,
			text: '2 850,00 €'
		});
		await rerender({ cents: 286200, text: '2 862,00 €' });
		expect(container.textContent).toBe('2 862,00 €');
		expect(moving(container)).toBe('62');
	});

	it('does not roll the same amount hidden or shown again', async () => {
		const { container, rerender } = await render(RollingAmount, { cents: 285000, text: '●●●●' });
		await rerender({ cents: 285000, text: '2 850,00 €' });
		expect(container.textContent).toBe('2 850,00 €');
		expect(moving(container)).toBe('');
	});

	it('lands on the latest amount when a change interrupts another', async () => {
		const { container, rerender } = await render(RollingAmount, { cents: 100, text: '1,00 €' });
		await rerender({ cents: 200, text: '2,00 €' });
		await rerender({ cents: 350, text: '3,50 €' });
		expect(container.textContent).toBe('3,50 €');
		expect(moving(container)).toBe('35');
	});

	it.each([
		['up for a rise', 100, 200, false],
		['down for a fall', 200, 100, true]
	])('moves %s', async (_, from, to, falls) => {
		const text = (cents: number) => `${cents / 100},00 €`;
		const { container, rerender } = await render(RollingAmount, { cents: from, text: text(from) });
		await rerender({ cents: to, text: text(to) });
		expect(container.querySelector('[data-rolling]')!.classList.contains('falls')).toBe(falls);
	});

	it('lines digits up from the right when the amount grows a digit', async () => {
		const { container, rerender } = await render(RollingAmount, { cents: 95000, text: '950,00 €' });
		await rerender({ cents: 195000, text: '1950,00 €' });
		expect(moving(container)).toBe('1');
	});

	it('goes back to plain text once the digits have landed', async () => {
		const { container, rerender } = await render(RollingAmount, { cents: 100, text: '1,00 €' });
		await rerender({ cents: 200, text: '2,00 €' });
		expect(moving(container)).toBe('2');
		await vi.waitFor(() => expect(container.querySelector('[data-rolling]')).toBeNull());
		expect(container.textContent).toBe('2,00 €');
	});

	it('changes at once for a reader who asked for less motion', async () => {
		vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
		const { container, rerender } = await render(RollingAmount, { cents: 100, text: '1,00 €' });
		await rerender({ cents: 200, text: '2,00 €' });
		expect(container.textContent).toBe('2,00 €');
		expect(moving(container)).toBe('');
	});
});
