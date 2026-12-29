import { describe, expect, it } from 'vitest';
import { DEFAULT_PDF_STYLE, mix, PDF_ACCENTS, readPdfStyle } from './style';

describe('readPdfStyle', () => {
	it('reads what is offered, any colour, and nothing more', () => {
		expect(readPdfStyle({ ...DEFAULT_PDF_STYLE, accent: '#FF00AA' })).toEqual({
			...DEFAULT_PDF_STYLE,
			accent: '#ff00aa'
		});
		const { face, ...rest } = readPdfStyle({ ...DEFAULT_PDF_STYLE, id: 'x' } as never)!;
		expect(face).toBe('budgetpilot');
		expect(rest).not.toHaveProperty('id');
	});

	it.each([
		{ face: 'comic' },
		{ ground: 'toString' },
		{ motif: '' },
		{ logo: 'http://example.test/x.png' },
		{ accent: 'red' },
		{ accent: '#fff' },
		{ accent: '#a3e635\n/' },
		{ accent: null },
		{ totals: 'on' },
		{ categories: undefined }
	])('refuses %o', (over) => {
		expect(readPdfStyle({ ...DEFAULT_PDF_STYLE, ...over })).toBeNull();
	});

	it('offers the default colour first', () => {
		expect(PDF_ACCENTS[0]).toBe(DEFAULT_PDF_STYLE.accent);
	});
});

it('mixes two colours', () => {
	expect(mix('#ffffff', '#000000', 0.2)).toBe('#cccccc');
	expect(mix('#0a0b0c', '#ffffff', 0)).toBe('#0a0b0c');
});
