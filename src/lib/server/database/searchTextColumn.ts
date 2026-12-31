import { foldForSearch } from '../transactions/searchText.ts';

/**
 * Writes `Transaction.labelFolded`, the text a search compares, wherever a label is written (#1904).
 *
 * Here and not in each writer: a row without it is missing from every search and nothing on screen
 * says so. Applied in `createPrismaClient`, the only place a client is built, so it also holds inside
 * a transaction. Two ways around it, and neither is in the tree (searchTextColumn.spec.ts): raw SQL,
 * and a transaction written through the relation of another model.
 */
type Labelled = { label?: string | { set?: string }; labelFolded?: unknown };

function withSearchText<Data>(data: Data): Data {
	const { label } = data as Labelled;
	const text = typeof label === 'object' ? label.set : label;
	return text === undefined ? data : { ...data, labelFolded: foldForSearch(text) };
}

type Call<Args, Result> = { args: Args; query: (args: Args) => Result };

const oneRow = <Args extends { data: unknown }, Result>({ args, query }: Call<Args, Result>) =>
	query({ ...args, data: withSearchText(args.data) });

const rows = <Args extends { data: unknown }, Result>({ args, query }: Call<Args, Result>) =>
	query({
		...args,
		data: Array.isArray(args.data) ? args.data.map(withSearchText) : withSearchText(args.data)
	});

export const searchTextExtension = {
	name: 'transaction-search-text',
	query: {
		transaction: {
			create: oneRow,
			update: oneRow,
			updateMany: oneRow,
			updateManyAndReturn: oneRow,
			createMany: rows,
			createManyAndReturn: rows,
			upsert: <Args extends { create: unknown; update: unknown }, Result>({
				args,
				query
			}: Call<Args, Result>) =>
				query({
					...args,
					create: withSearchText(args.create),
					update: withSearchText(args.update)
				})
		}
	}
} as const;
