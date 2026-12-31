import { describe, expect, it } from 'vitest';
import { creationOrder, namedPage, searchedText } from './longList';

describe('creationOrder', () => {
	// Past what is counted, sorting by date would read and sort every row of the table.
	it('follows the date while the rows are counted, and the ids past that', () => {
		expect(creationOrder(false, 'asc')).toEqual([{ createdAt: 'asc' }, { id: 'asc' }]);
		expect(creationOrder(true, 'desc')).toEqual([{ id: 'desc' }]);
	});
});

describe('searchedText', () => {
	it('trims, lowers, bounds, and drops a NUL', () => {
		expect(searchedText('  Paul\0@Example.TEST ')).toBe('paul@example.test');
		expect(searchedText('a'.repeat(400))).toHaveLength(100);
		expect(searchedText(null)).toBe('');
	});
});

describe('namedPage in an order the database cannot give', () => {
	const rows = ['b10', 'é2', 'b9', 'a1'].map((name) => ({ id: `id-${name}`, name }));
	const list = {
		count: async () => rows.length,
		names: async () => rows,
		textsOf: ({ name }: { name: string }) => [name],
		// As an engine answers `id in (…)`: in its own order, not the one asked for.
		read: async (among: { id?: { in: string[] } }) =>
			rows.filter(({ id }) => among.id === undefined || among.id.in.includes(id)),
		order: (a: { name: string }, b: { name: string }) =>
			a.name.localeCompare(b.name, 'fr', { numeric: true })
	};
	const names = (page: { rows: { name: string }[] }) => page.rows.map(({ name }) => name);

	it('orders every row, then cuts the page', async () => {
		expect.assertions(3);
		const first = await namedPage({ search: '', page: null, perPage: 3 }, list);
		expect(names(first)).toEqual(['a1', 'b9', 'b10']);
		expect(first.paging).toMatchObject({ total: 4, totalPages: 2 });
		expect(names(await namedPage({ search: '', page: '2', perPage: 3 }, list))).toEqual(['é2']);
	});

	it('orders what a search found', async () => {
		expect.assertions(1);
		expect(names(await namedPage({ search: 'B', page: null }, list))).toEqual(['b9', 'b10']);
	});
});
