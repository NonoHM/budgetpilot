import { page, userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import InfoTip from './InfoTip.svelte';
import { HOVER_INTENT_DELAY_MS } from './Tooltip.svelte';

const TEXT = 'Seuls les flux confirmés alimentent la projection. Confiance : régularité du rythme.';

async function mount(css: string) {
	const host = document.createElement('div');
	host.style.cssText = css;
	document.body.append(host);
	await render(InfoTip, { target: host, props: { text: TEXT } });
	return page.getByRole('button', { name: TEXT });
}

afterEach(() => document.body.replaceChildren());

describe('InfoTip.svelte', () => {
	// A finger gives a press and, on iOS, no focus: the press alone opens it.
	it('opens on a press, and stays open past the hover delay', async () => {
		const button = await mount('margin: 200px');
		button.element().dispatchEvent(new MouseEvent('click', { bubbles: true }));
		await expect.element(page.getByRole('tooltip')).toHaveTextContent(TEXT);
		await new Promise((resolve) => setTimeout(resolve, HOVER_INTENT_DELAY_MS + 100));
		expect(page.getByRole('tooltip').elements()).toHaveLength(1);
	});

	it('opens on a real click, which focuses first', async () => {
		const button = await mount('margin: 200px');
		await userEvent.click(button);
		await new Promise((resolve) => setTimeout(resolve, 300));
		await expect.element(page.getByRole('tooltip')).toBeVisible();
	});

	it('closes on a press elsewhere', async () => {
		const button = await mount('margin: 200px');
		button.element().dispatchEvent(new MouseEvent('click', { bubbles: true }));
		await expect.element(page.getByRole('tooltip')).toBeInTheDocument();
		document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
		await expect.poll(() => page.getByRole('tooltip').elements().length).toBe(0);
	});

	// Both corners inside a card that clips: `elementFromPoint` ignores the bubble (no pointer
	// events), so the bubble is made hittable before asking what is painted there.
	it.each([
		['near the right edge', 'position: absolute; top: 200px; right: 4px; overflow: hidden'],
		['near the top', 'position: absolute; top: 4px; left: 4px; overflow: hidden']
	])('is whole on screen inside a clipping card, %s', async (_, css) => {
		await page.viewport(390, 700);
		const button = await mount(css);
		(button.element() as HTMLElement).focus();
		const tip = page.getByRole('tooltip');
		await expect.element(tip).toBeInTheDocument();
		const element = tip.element() as HTMLElement;
		element.style.pointerEvents = 'auto';
		const box = element.getBoundingClientRect();
		for (const [x, y] of [
			[box.left + 12, box.top + 3],
			[box.right - 12, box.bottom - 3]
		]) {
			expect(document.elementFromPoint(x, y)).toBe(element);
		}
	});
});
