import { expect } from 'vitest';

/** How many lines a control's words take. A second line fills a 44 px button edge to edge. */
export function labelLines(control: HTMLElement): number {
	const range = document.createRange();
	range.selectNodeContents(control);
	const tops = [...range.getClientRects()].filter((r) => r.width > 1).map((r) => Math.round(r.top));
	return new Set(tops).size;
}

/**
 * The one rule for a page header's actions at 390 (owner 2026-12-05, #1295): every action is a
 * button the eye reads as one (filled or bordered, never bare text), 44 px tall, and either fills
 * the row or shares it with one other at equal width. The first is the page's primary action and
 * the only filled one. Read on the visible `[data-header-actions]` block.
 */
export function expectHeaderActionsAt390(root: ParentNode = document): HTMLElement[] {
	const block = [...root.querySelectorAll<HTMLElement>('[data-header-actions]')].find((el) =>
		el.checkVisibility()
	);
	expect(block, 'no visible [data-header-actions] block').toBeDefined();
	const row = block!.getBoundingClientRect();
	expect(row.width).toBeGreaterThan(350);
	const controls = [...block!.querySelectorAll<HTMLElement>('a, button')].filter((el) =>
		el.checkVisibility()
	);
	expect(controls.length).toBeGreaterThan(0);
	const half = (row.width - 8) / 2;
	const icons = controls.filter((c) => c.textContent?.trim() === '').length;
	const fills = controls.map((c) => getComputedStyle(c).backgroundColor);
	for (const c of controls) {
		const r = c.getBoundingClientRect();
		const name = c.textContent?.trim();
		expect(Math.round(r.height), `${name} height`).toBe(44);
		// An icon alone is a 44 px square named for assistive tech (design-referential « Icon, text or
		// both »), and the button beside it takes the rest of the row.
		const icon = name === '' && Math.round(r.width) === 44 && !!c.getAttribute('aria-label');
		const full = Math.abs(r.width - row.width) <= 1;
		const shared = Math.abs(r.width - half) <= 1;
		// Beside an icon, the same two: the rest of the row, alone or in two equal halves.
		const rest = row.width - 52;
		const besideIcon =
			icons > 0 && [rest, (rest - 8) / 2].some((width) => Math.abs(r.width - width) <= 1);
		expect(icon || full || shared || besideIcon, `${name} width ${r.width} of ${row.width}`).toBe(
			true
		);
		const style = getComputedStyle(c);
		const drawn = style.backgroundColor !== 'rgba(0, 0, 0, 0)' || style.borderTopWidth !== '0px';
		expect(drawn, `${name} reads as plain text`).toBe(true);
		expect(labelLines(c), `${name} wraps`).toBeLessThanOrEqual(1);
		expect(name !== '' || icon, 'an action carries its word or is a named icon').toBe(true);
	}
	// The primary leads, and no secondary shares its fill.
	expect(
		fills.slice(1).every((f) => f !== fills[0]),
		'first action is not the only filled one'
	).toBe(true);
	return controls;
}
