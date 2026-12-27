import { page, userEvent } from 'vitest/browser';
import { createRawSnippet } from 'svelte';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import { MOTION } from '$lib/motion';
import SegmentedControl from './SegmentedControl.svelte';

const options = [
	{ value: 'curve', label: 'Courbe' },
	{ value: 'donut', label: 'Donut' }
];
const iconSnippet = () => createRawSnippet(() => ({ render: () => '<i aria-hidden="true">x</i>' }));

describe('the selected pill', () => {
	const pill = () => document.querySelector<HTMLElement>('[role="tab"] [data-pill]')!;

	it('slides the pill from the old tab to the new one on a press', async () => {
		await render(SegmentedControl, { options, value: 'curve', icon: iconSnippet() });
		expect(pill().getAnimations()).toHaveLength(0);

		(page.getByRole('tab', { name: 'Donut' }).element() as HTMLElement).click();
		await expect
			.poll(() => pill().closest('[role="tab"]')!.getAttribute('aria-label'))
			.toBe('Donut');
		const [animation] = pill().getAnimations();
		const effect = animation.effect as KeyframeEffect;
		expect(effect.getTiming().duration).toBe(MOTION.pillMs);
		expect(parseFloat(String(effect.getKeyframes()[0].left))).toBeLessThan(0);
	});

	// Arrows are pressed in series: the choice has to be there at once.
	it('does not slide for a keyboard choice', async () => {
		await render(SegmentedControl, { options, value: 'curve', icon: iconSnippet() });
		page.getByRole('tab', { name: 'Courbe' }).element().focus();
		await userEvent.keyboard('{ArrowRight}');
		expect(pill().closest('[role="tab"]')!.getAttribute('aria-label')).toBe('Donut');
		expect(pill().getAnimations()).toHaveLength(0);
	});
});
