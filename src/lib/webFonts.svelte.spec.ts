import { afterEach, describe, expect, it } from 'vitest';
import '../routes/layout.css';
import { pageTitle, sectionTitle } from './styles';

const TEXT = 'Stack Sans Text';
const HEADING = 'Bricolage Grotesque';

function firstFamily(html: string): string {
	document.body.innerHTML = html;
	const el = document.body.querySelector('[data-target]')!;
	return getComputedStyle(el).fontFamily.split(',')[0].replaceAll(/["']/g, '');
}

describe('the two typefaces', () => {
	afterEach(() => {
		document.body.innerHTML = '';
	});

	it.each([TEXT, HEADING])('loads %s from the app itself', async (family) => {
		const faces = await document.fonts.load(`700 16px "${family}"`);
		expect(faces.map((f) => [f.family.replaceAll('"', ''), f.status])).toEqual([
			[family, 'loaded']
		]);
	});

	it('sets text and controls in the text face', () => {
		expect(firstFamily('<p data-target>x</p>')).toBe(TEXT);
		expect(firstFamily('<button data-target>x</button>')).toBe(TEXT);
		expect(firstFamily('<input data-target />')).toBe(TEXT);
	});

	it('sets h1, h2 and both title tokens in the heading face', () => {
		expect(firstFamily('<h1 data-target>x</h1>')).toBe(HEADING);
		expect(firstFamily('<h2 data-target>x</h2>')).toBe(HEADING);
		expect(firstFamily(`<p data-target class="${pageTitle}">x</p>`)).toBe(HEADING);
		expect(firstFamily(`<h3 data-target class="${sectionTitle}">x</h3>`)).toBe(HEADING);
	});

	it('lets a small label that is a heading keep the text face', () => {
		expect(firstFamily('<h2 data-target class="font-sans">x</h2>')).toBe(TEXT);
	});

	// Until a font file arrives the browser draws a stand-in. A stand-in of another size moves every
	// line of the page when the real one lands.
	it.each([TEXT, HEADING])('gives %s a stand-in of the same line height', async (family) => {
		await document.fonts.load(`700 16px "${family}"`);
		const height = (name: string) => {
			document.body.innerHTML = `<span style="font: 700 100px '${name}'; line-height: normal; display: block">x</span>`;
			return document.body.firstElementChild!.getBoundingClientRect().height;
		};
		expect(Math.abs(height(`${family} Fallback`) - height(family))).toBeLessThanOrEqual(1);
	});
});
