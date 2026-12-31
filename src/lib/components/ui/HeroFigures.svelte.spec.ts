import { afterEach, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import '../../../routes/layout.css';
import { formatCents } from '$lib/domain/budget';
import HeroFigures from './HeroFigures.svelte';

const props = (balance: number) => ({
	lead: { label: 'Solde', cents: balance },
	figures: [
		{ label: 'Revenus', cents: 285000, tone: 'in' as const },
		{ label: 'Dépenses', cents: 42862, tone: 'out' as const }
	]
});

/** The pixel a browser paints for a CSS colour, whatever notation it is written in. */
function rgb(color: string): [number, number, number] {
	const context = Object.assign(document.createElement('canvas'), {
		width: 1,
		height: 1
	}).getContext('2d')!;
	context.fillStyle = color;
	context.fillRect(0, 0, 1, 1);
	return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3) as [number, number, number];
}
function luminance(color: string): number {
	const [r, g, b] = rgb(color).map((v) => {
		const c = v / 255;
		return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

describe('HeroFigures', () => {
	afterEach(() => document.documentElement.removeAttribute('data-theme'));

	it('leads with the balance, then the figures it is made of', async () => {
		const { container } = await render(HeroFigures, props(242138));
		expect([...container.querySelectorAll('dt')].map((e) => e.textContent)).toEqual([
			'Solde',
			'Revenus',
			'Dépenses'
		]);
		expect([...container.querySelectorAll('dd')].map((e) => e.textContent?.trim())).toEqual(
			[242138, 285000, 42862].map((cents) => formatCents(cents))
		);
	});

	it('writes a date in plain ink, and every amount in the pair it is given', async () => {
		const { container } = await render(HeroFigures, {
			lead: { label: 'Reste', cents: 1500 },
			figures: [
				{ label: 'Fin', text: 'août 2040' },
				{ label: 'Intérêts', cents: 300, tone: 'out' as const }
			],
			denomination: { currency: 'JPY', exponent: 0 }
		});
		const [lead, end, interest] = [...container.querySelectorAll('dd')];
		expect(lead.textContent).toMatch(/1.500.*(¥|JPY)/);
		expect(end.textContent).toBe('août 2040');
		expect(getComputedStyle(end).color).toBe(getComputedStyle(lead).color);
		expect(getComputedStyle(interest).color).not.toBe(getComputedStyle(lead).color);
	});

	it('writes a note under a figure, and an amount with no direction in plain ink', async () => {
		const { container } = await render(HeroFigures, {
			lead: { label: 'Reste', cents: 1500, note: '52 % épargnés' },
			figures: [
				{ label: 'Budget total', cents: 9000 },
				{ label: 'Dépensé', cents: 7500, tone: 'out' as const, note: '+3,00 €' }
			]
		});
		const [lead, leadNote, total, spent, spentNote] = [...container.querySelectorAll('dd')];
		expect([leadNote, spentNote].map((note) => note.textContent?.trim())).toEqual([
			'52 % épargnés',
			'+3,00 €'
		]);
		expect(getComputedStyle(total).color).toBe(getComputedStyle(lead).color);
		expect(getComputedStyle(spent).color).not.toBe(getComputedStyle(lead).color);
	});

	it('keeps the notes level when the main figure has one too', async () => {
		await page.viewport(1280, 900);
		const { container } = await render(HeroFigures, {
			lead: { label: 'Reste', cents: 1500, note: '52 % épargnés' },
			figures: [{ label: 'Dépensé', cents: 7500, note: '+3,00 €' }]
		});
		const [, leadNote, , note] = [...container.querySelectorAll('dd')];
		const bottom = (element: Element) => element.getBoundingClientRect().bottom;
		expect(Math.abs(bottom(note) - bottom(leadNote))).toBeLessThan(3);
	});

	// The card is dark in both themes, so its text must be too: a token left on the page's side
	// paints near-black on ink in the light theme only.
	it.each([
		['light', false],
		['dark', false],
		['light', true],
		['dark', true]
	])('keeps every text at 4.5:1 or more in the %s theme, busy: %s', async (theme, busy) => {
		document.documentElement.setAttribute('data-theme', theme);
		const { container } = await render(HeroFigures, {
			...props(-242138),
			lead: { label: 'Solde', cents: -242138, note: '+6,98 €' },
			busy
		});
		const ground = luminance(
			getComputedStyle(container.querySelector('[data-hero]')!).backgroundColor
		);
		expect(ground).toBeLessThan(0.03);
		await expect
			.poll(() => getComputedStyle(container.querySelector('dl')!).opacity)
			.toBe(busy ? '0.9' : '1');
		// What the eye gets: the text's own colour, faded towards the card by the busy state.
		const paint = getComputedStyle(container.querySelector('[data-hero]')!).backgroundColor;
		const mixed = (color: string) => {
			const alpha = busy ? 0.9 : 1;
			const [front, back] = [rgb(color), rgb(paint)];
			return `rgb(${front.map((v, i) => Math.round(v * alpha + back[i] * (1 - alpha))).join()})`;
		};
		for (const element of container.querySelectorAll('dt, dd')) {
			const ratio = (luminance(mixed(getComputedStyle(element).color)) + 0.05) / (ground + 0.05);
			expect(ratio, element.textContent ?? '').toBeGreaterThanOrEqual(4.5);
		}
	});

	// The second amount is near the largest one the app accepts, times what a month can add up to (#1744).
	it.each(
		[320, 390, 1024, 1280].flatMap((width) => [11285000, 725125000000].map((c) => [c, width]))
	)('holds a large negative amount (%i) inside the card at %i', async (cents, width) => {
		await page.viewport(width, 800);
		const { container } = await render(HeroFigures, {
			lead: { label: 'Solde', cents: -cents },
			figures: props(0).figures.map((figure) => ({ ...figure, cents }))
		});
		await document.fonts.ready;
		const card = container.querySelector('[data-hero]')!.getBoundingClientRect();
		for (const element of container.querySelectorAll('dd')) {
			const range = document.createRange();
			range.selectNodeContents(element);
			const text = range.getBoundingClientRect();
			expect(text.right).toBeLessThanOrEqual(card.right - 16);
			expect(text.height, 'one line').toBeLessThan(
				1.8 * parseFloat(getComputedStyle(element).fontSize)
			);
			expect(parseFloat(getComputedStyle(element).fontSize)).toBeGreaterThanOrEqual(11.99);
		}
	});
});
