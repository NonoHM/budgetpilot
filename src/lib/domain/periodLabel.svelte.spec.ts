import { afterEach, describe, expect, it } from 'vitest';
import '../../routes/layout.css';
import { estimateValueWidthPx } from './periodLabel';

/**
 * The estimator's table against the font itself. The face ships with the app, so the width is the
 * same on every machine and a font change reddens this instead of silently overflowing the trigger.
 */
describe('estimateValueWidthPx against the rendered text', () => {
	afterEach(() => {
		document.body.innerHTML = '';
	});

	it.each([
		'3 mars 2026 → 12 juin 2026',
		'30 septembre 2026 → 28 février 2027',
		'3 mars → 12 juin',
		'30 septembre → 28 février',
		'30 septembre → 28 novembre',
		'2024 → 2026',
		"jusqu'au 28 février 2027",
		'depuis le 30 septembre 2026',
		'03/03/26 → 12/06/26',
		'from 30 September 2026',
		'until 28 February 2027'
	])('covers %s without wasting more than 8 px', async (text) => {
		await document.fonts.load('400 14px "Stack Sans Text"');
		document.body.innerHTML = '<span class="text-sm whitespace-pre tabular-nums"></span>';
		const span = document.body.querySelector('span')!;
		span.textContent = text;
		const measured = span.getBoundingClientRect().width;
		// The safe side is over: an under-estimate overflows a slot that has no ellipsis.
		expect(estimateValueWidthPx(text)).toBeGreaterThanOrEqual(measured - 0.5);
		expect(estimateValueWidthPx(text)).toBeLessThanOrEqual(measured + 8);
	});
});
