import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import { formatCents } from '$lib/domain/budget';
import KpiStrip from './KpiStrip.svelte';

const items = (cents: number) => [
	...['Income', 'Expenses', 'Balance'].map((label) => ({
		label,
		cents,
		text: formatCents(cents, 'fr', { currency: 'HUF', exponent: 2 }),
		tone: 'text-zinc-900'
	})),
	{ label: 'Transactions', text: '4', tone: 'text-zinc-900' },
	{ label: 'Per day', cents: 1, text: '1,00', tone: 'text-zinc-900' },
	{ label: 'Rate', text: '12 %', tone: 'text-zinc-900' }
];

async function figures(cents: number, width: number) {
	await page.viewport(width, 800);
	const { container } = await render(KpiStrip, { items: items(cents) });
	// The width of a phone screen, then of the strip beside the navigation at 1280.
	(container as HTMLElement).style.width = width === 390 ? '358px' : '960px';
	await document.fonts.ready;
	const shown = [...container.querySelectorAll<HTMLElement>('[data-kpi-figure]')].filter(
		(figure) => figure.offsetParent !== null
	);
	return shown.map((figure) => {
		const range = document.createRange();
		range.selectNodeContents(figure);
		return {
			size: parseFloat(getComputedStyle(figure).fontSize),
			spill: range.getBoundingClientRect().right - figure.getBoundingClientRect().right,
			left: figure.getBoundingClientRect().left
		};
	});
}

describe('KpiStrip', () => {
	// #1744: figures above a million ran into the next tile.
	it.each([390, 1280])('keeps ordinary figures at their size at %i', async (width) => {
		const shown = await figures(9900, width);
		expect(shown).toHaveLength(6);
		expect(new Set(shown.map((figure) => figure.size))).toEqual(new Set([24]));
		expect(new Set(shown.map((figure) => figure.left)).size).toBe(width === 390 ? 2 : 6);
	});

	// An ordinary balance or yearly income keeps its place too, and 1024 px is a narrower strip.
	it.each([
		[1280, '-1 250,75 €', 6],
		[1280, '112 345,67 €', 3],
		[1024, '2 900,50 €', 3]
	])('picks its columns from the width and the figure (%i, %s)', async (width, text, columns) => {
		await page.viewport(width, 800);
		const { container } = await render(KpiStrip, { items: [{ ...items(0)[0], text }] });
		const strip = container.querySelector('[data-kpi-strip]')!;
		expect(getComputedStyle(strip).gridTemplateColumns.split(' ')).toHaveLength(columns);
	});

	it.each([
		[390, 145025000, 16],
		[390, 725125000000, 13],
		[1280, 145025000, 24],
		[1280, 725125000000, 24]
	])('holds every figure in its tile, at one size (%i, %i)', async (width, cents, atLeast) => {
		const shown = await figures(cents, width);
		expect(shown).toHaveLength(6);
		for (const figure of shown) expect(figure.spill).toBeLessThanOrEqual(0.5);
		// The rule between two tiles takes a pixel off one of them: a tenth of a pixel on the figure.
		const sizes = shown.map((figure) => figure.size);
		expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThan(0.2);
		expect(shown[0].size).toBeGreaterThanOrEqual(atLeast);
		expect(new Set(shown.map((figure) => figure.left)).size).toBe(width === 390 ? 2 : 3);
	});
});
