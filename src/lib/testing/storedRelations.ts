interface FixtureRow {
	id: string;
	category?: { name: string } | null;
	splits?: ReadonlyArray<{ amountCents: number; position: number; category: { name: string } }>;
}

/**
 * A mocked `prisma` whose transactions carry their category and parts, made to answer as the database
 * does since #1902: `readDashboardDataForRange` reads the member's categories and the parts of a range
 * beside its rows. The fixtures keep saying them on the row, where a test reads best.
 */
export function withStoredRelations<
	Client extends {
		transaction: { findMany: (args: never) => Promise<unknown> };
		category?: { findMany?: () => Promise<unknown> };
	}
>(prisma: Client) {
	let read: FixtureRow[] = [];
	return {
		...prisma,
		transaction: {
			...prisma.transaction,
			findMany: async (args: never) => {
				const rows = ((await prisma.transaction.findMany(args)) ?? []) as FixtureRow[];
				read = [...read, ...rows];
				// A category's name serves as its id.
				return rows.map((row) => ({ ...row, categoryId: row.category?.name ?? null }));
			}
		},
		category: {
			...prisma.category,
			// What the test itself says of the categories comes first.
			findMany: async () =>
				(await prisma.category?.findMany?.()) ??
				[
					...new Set(
						read.flatMap(({ category, splits = [] }) =>
							[category, ...splits.map((split) => split.category)].flatMap((one) => one?.name ?? [])
						)
					)
				].map((name) => ({ id: name, name }))
		},
		transactionSplit: {
			findMany: async () =>
				[...new Map(read.map((row) => [row.id, row])).values()].flatMap(({ id, splits = [] }) =>
					splits.map(({ category, ...split }) => ({
						...split,
						transactionId: id,
						categoryId: category.name
					}))
				)
		}
	};
}
