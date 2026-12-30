import { describe, expect, it } from 'vitest';
import { COUNTED_ROWS, pageOf, ROWS_PER_PAGE } from './paging';

describe('pageOf', () => {
	it('has one page for an empty list', () => {
		expect(pageOf(0, null)).toEqual({
			page: 1,
			totalPages: 1,
			total: 0,
			more: false,
			hasPrevious: false,
			hasNext: false,
			skip: 0,
			take: ROWS_PER_PAGE
		});
	});

	it('says where a page in the middle starts', () => {
		expect(pageOf(120, '2')).toMatchObject({ skip: 50, hasPrevious: true, hasNext: true });
		expect(pageOf(120, '3')).toMatchObject({ skip: 100, hasNext: false, totalPages: 3 });
	});

	it.each([null, '', '0', '-2', '1.5', 'x', '1e3', '9'.repeat(400)])(
		'reads « %s » as the first page',
		(asked) => expect(pageOf(120, asked).page).toBe(1)
	);

	it('brings a page past the end back to the last one', () => {
		expect(pageOf(120, '9')).toMatchObject({ page: 3, skip: 100 });
	});

	it('never goes past what is counted, and says that there is more', () => {
		expect(pageOf(COUNTED_ROWS, '999999')).toMatchObject({ total: COUNTED_ROWS, more: false });
		const last = pageOf(COUNTED_ROWS + 1, '999999');
		expect(last).toMatchObject({ total: COUNTED_ROWS, more: true, hasNext: false });
		expect(last.skip + last.take).toBe(COUNTED_ROWS);
	});

	// #1913: 13,089 proposed transfers, the last 3,089 on no page.
	it('reaches the last row of a list worked out whole', () => {
		expect(pageOf(13_089, '999999', ROWS_PER_PAGE, Infinity)).toMatchObject({
			total: 13_089,
			page: 262,
			skip: 13_050,
			more: false
		});
	});
});
