import { categoryDisplayName } from '$lib/domain/categoryLabels';
import type { CategorySort } from '$lib/domain/categorySort';
import { getLocale } from '$lib/paraglide/runtime';
import { namedPage } from '$lib/server/database/longList';

type Category = { id: string; name: string };

/**
 * One page of the member's categories (#1879), out of the ones the page has read already: the offer
 * to rename the default ones compares them all.
 */
export function categoriesPage<Row extends Category>(
	categories: readonly Row[],
	countOf: (category: Row) => number,
	asked: { search: string; page: string | null; perPage: number; sort: CategorySort }
) {
	const { key, dir } = asked.sort;
	const way = dir === 'asc' ? 1 : -1;
	const collator = new Intl.Collator(getLocale(), { numeric: true, sensitivity: 'base' });
	const byName = (a: Row, b: Row) =>
		collator.compare(categoryDisplayName(a.name), categoryDisplayName(b.name));
	return namedPage<Row, Row>(asked, {
		count: async () => categories.length,
		names: async () => [...categories],
		textsOf: ({ name }) => [categoryDisplayName(name)],
		read: async ({ id }) => {
			const wanted = new Set(id?.in);
			return categories.filter((category) => wanted.has(category.id));
		},
		// As many transactions: by name, both ways.
		order: (a, b) =>
			key === 'name' ? way * byName(a, b) : way * (countOf(a) - countOf(b)) || byName(a, b)
	});
}
