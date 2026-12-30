import { describe, expect, it } from 'vitest';
import { pageAfterResize, parseRowsPerPage, rowsPerPageCookie } from './rowsPerPage';

describe('parseRowsPerPage', () => {
	it('takes the sizes of the list', () => {
		expect([25, 50, 100].map((n) => parseRowsPerPage(String(n)))).toEqual([25, 50, 100]);
	});

	it.each([undefined, '', '0', '-50', '51', '50.0', '1e2', '100000', ' 50'])(
		'reads %j as 25',
		(raw) => {
			expect(parseRowsPerPage(raw)).toBe(25);
		}
	);
});

describe('pageAfterResize', () => {
	it('keeps the first row in view on the page it opens', () => {
		// Row 51 opens page 3 of 25: it is on page 2 of 50 and on page 1 of 100.
		expect(pageAfterResize(3, 25, 50)).toBe(2);
		expect(pageAfterResize(3, 25, 100)).toBe(1);
		expect(pageAfterResize(2, 100, 25)).toBe(5);
		expect(pageAfterResize(1, 50, 25)).toBe(1);
	});
});

it('is kept by the browser under its own name', () => {
	expect(rowsPerPageCookie(50, true)).toMatch(/^bp-rows=50; path=\/; .*secure$/);
});
