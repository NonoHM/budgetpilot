import { describe, expect, it } from 'vitest';
import '../../routes/layout.css';
import { formatCents } from './budget';
import { textEms, textPx } from './textFit';

const SIZE = 100;

/** The width the browser gives the text, in the app's own font at its heaviest. */
async function drawn(text: string): Promise<number> {
	await document.fonts.load(`700 ${SIZE}px "Stack Sans Text"`);
	const span = document.createElement('span');
	span.className = 'font-bold tabular-nums whitespace-pre font-sans';
	span.style.fontSize = `${SIZE}px`;
	span.textContent = text;
	document.body.append(span);
	const width = span.getBoundingClientRect().width / SIZE;
	span.remove();
	return width;
}

const AMOUNTS = [
	['EUR', 2, 290050],
	['EUR', 2, -125075],
	['HUF', 2, 145025000],
	['HUF', 2, -725125000000],
	['MKD', 2, 999999999999],
	['VND', 0, 9999999999],
	['KWD', 3, 9999999999999],
	['USD', 2, 123456789]
] as const;

describe('textEms', () => {
	it.each(AMOUNTS.flatMap((a) => [['fr', ...a] as const, ['en', ...a] as const]))(
		'covers what the browser draws, by a tenth at most (%s, %s, %i, %i)',
		async (locale, currency, exponent, cents) => {
			const text = formatCents(cents, locale, { currency, exponent });
			const real = await drawn(text);
			// Below it the figure spills; far above it, a figure that fits would shrink for nothing.
			expect(textEms(text), text).toBeGreaterThanOrEqual(real);
			expect(textEms(text), text).toBeLessThanOrEqual(real * 1.1);
		}
	);
});

describe('textPx', () => {
	// The browser of a developer machine may place characters on fractions of a pixel, and CI's on
	// whole ones, so the rounding is worked out here instead of measured.
	it.each([12, 14])('leaves room for characters drawn on whole pixels at %i px', (size) => {
		for (const [currency, exponent, cents] of AMOUNTS) {
			const text = formatCents(cents, 'fr', { currency, exponent });
			const digits = text.replace(/\D/g, '').length;
			expect(textPx(text, size)).toBeGreaterThanOrEqual(textEms(text) * size);
			expect(textPx(text, size)).toBeGreaterThanOrEqual(digits * Math.round(0.622 * size));
		}
		expect(textPx('1111111111', 14)).toBe(90);
	});
});
