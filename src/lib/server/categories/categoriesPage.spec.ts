import { describe, expect, it } from 'vitest';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { categoryDisplayName } from '$lib/domain/categoryLabels';
import { CATEGORY_SORT } from '$lib/domain/categorySort';
import { parseTableSort } from '$lib/domain/tableSort';
import { categoriesPage } from './categoriesPage';

const counts: Record<string, number> = { a: 5, b: 0, c: 12, d: 5 };
const categories = [
	{ id: 'a', name: 'zoo' },
	{ id: 'b', name: 'Épargne' },
	{ id: 'c', name: 'Food' },
	{ id: 'd', name: UNCLASSIFIED_CATEGORY }
];
const ask = async (sort = '', changes: object = {}) => {
	const { rows, paging } = await categoriesPage(categories, ({ id }) => counts[id], {
		search: '',
		page: null,
		perPage: 25,
		sort: parseTableSort(sort, CATEGORY_SORT),
		...changes
	});
	return { ids: rows.map(({ id }) => id).join(''), total: paging.total };
};

describe('the categories a page at a time (#1879)', () => {
	it('reads names as a person does, the unclassified one by the name on screen', async () => {
		expect((await ask()).ids).toBe('bcda');
		expect((await ask('name:desc')).ids).toBe('adcb');
	});

	it('sorts by transactions, and by name where they are as many', async () => {
		expect((await ask('count:desc')).ids).toBe('cdab');
		expect((await ask('count:asc')).ids).toBe('bdac');
	});

	it('finds a name whatever its accents, never by the stored word nobody sees', async () => {
		expect((await ask('', { search: 'epar' })).ids).toBe('b');
		expect((await ask('', { search: categoryDisplayName(UNCLASSIFIED_CATEGORY) })).ids).toBe('d');
	});

	it('turns the page', async () => {
		expect(await ask('', { perPage: 3, page: '2' })).toEqual({ ids: 'a', total: 4 });
	});
});
