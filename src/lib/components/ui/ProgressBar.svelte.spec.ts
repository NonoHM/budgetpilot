import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import ProgressBar from './ProgressBar.svelte';

describe('ProgressBar', () => {
	it('fills the share it is given and hatches what is left', async () => {
		const { container } = await render(ProgressBar, { percent: 25, tone: 'ok' });
		const track = container.querySelector<HTMLElement>('[data-progress]')!;
		const fill = track.firstElementChild!;
		expect(getComputedStyle(track).backgroundImage).toContain('repeating-linear-gradient');
		expect(track.offsetWidth).toBeGreaterThan(100);
		await expect
			.poll(() => Math.round((fill.getBoundingClientRect().width / track.offsetWidth) * 100))
			.toBe(25);
	});

	it.each([
		['ok', 'bg-emerald-500'],
		['warning', 'bg-amber-500'],
		['danger', 'bg-rose-500'],
		['neutral', 'bg-zinc-800']
	] as const)('paints %s with its own colour', async (tone, colour) => {
		const { container } = await render(ProgressBar, { percent: 50, tone });
		expect(container.querySelector('[data-progress]')!.firstElementChild!.classList).toContain(
			colour
		);
	});
});
