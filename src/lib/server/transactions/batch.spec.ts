import { beforeEach, describe, expect, it, vi } from 'vitest';
import { otherRequests } from '$lib/testing/otherRequests';

interface Row {
	id: string;
	date: Date;
	label: string;
	userId: string;
}

interface Clause {
	userId?: string;
	date?: { gte?: Date; gt?: Date; lt?: Date; lte?: Date };
	AND?: Clause[];
	OR?: Clause[];
}

const db = vi.hoisted(() => {
	const rows: Row[] = [];

	return {
		rows,
		prisma: {
			transaction: {
				// Whether the last row of a batch still matches: `where` is [the caller's, { id }].
				findFirst: vi.fn(
					async ({ where }: { where: { AND: [{ userId?: string }, { id: string }] } }) => {
						const [{ userId, ...unmodelled }, { id }] = where.AND;
						if (Object.keys(unmodelled).length > 0) throw new Error('batch.spec fake: findFirst');
						return rows.find((row) => row.id === id && (!userId || row.userId === userId)) ?? null;
					}
				),
				// Faithful cursor-paginated findMany: sorts by (date desc, id desc) — the exact
				// order forEachTransactionBatch always requests — then applies cursor+skip / take,
				// mirroring real Prisma semantics closely enough to test the scan loop itself.
				findMany: vi.fn(
					async ({
						where,
						orderBy,
						cursor,
						skip,
						take
					}: {
						where?: Clause;
						orderBy?: Array<Record<string, 'asc' | 'desc'>>;
						cursor?: { id: string };
						skip?: number;
						take?: number;
					}) => {
						// THE FAKE APPLIES `where`, AND THROWS ON ANYTHING IT CANNOT APPLY.
						//
						// It used to be `void where` — every tenancy property of the function under test
						// was therefore untested by this file: deleting `where` from the real query, or
						// letting the cursor spread clobber it, left all six tests green. That is the
						// silently-widening fake CLAUDE.md records, and it is worse here than elsewhere
						// because this helper is the ONLY thing standing between a batched scan and
						// another user's rows.
						//
						// Throwing on an unmodelled key rather than ignoring it is the other half:
						// a fake that narrows on something it does not understand fails noisily and
						// sends you to look, while one that ignores it ships.
						const matches = (row: Row, clause: Clause): boolean =>
							Object.entries(clause).every(([key, value]) => {
								if (key === 'AND') return clause.AND!.every((part) => matches(row, part));
								if (key === 'OR') return clause.OR!.some((part) => matches(row, part));
								if (key === 'userId') return row.userId === value;
								if (key === 'date') {
									const { gte, gt, lt, lte } = clause.date!;
									return (
										(!gte || row.date >= gte) &&
										(!gt || row.date > gt) &&
										(!lt || row.date < lt) &&
										(!lte || row.date <= lte)
									);
								}
								throw new Error(
									`batch.spec fake cannot model where.${key} — model it or assert against a real engine`
								);
							});
						let result = rows.filter((row) => matches(row, where ?? {}));
						result = result.sort((a, b) => {
							for (const clause of orderBy ?? []) {
								const [field, dir] = Object.entries(clause)[0] as [keyof Row, 'asc' | 'desc'];
								const av = a[field];
								const bv = b[field];
								let cmp = 0;
								if (av instanceof Date && bv instanceof Date) cmp = av.getTime() - bv.getTime();
								else if (av! < bv!) cmp = -1;
								else if (av! > bv!) cmp = 1;
								if (cmp !== 0) return dir === 'desc' ? -cmp : cmp;
							}
							return 0;
						});
						if (cursor) {
							const idx = result.findIndex((r) => r.id === cursor.id);
							result = idx === -1 ? [] : result.slice(idx + (skip ?? 0));
						}
						if (typeof take === 'number') result = result.slice(0, take);
						return result;
					}
				)
			}
		}
	};
});

vi.mock('$lib/server/db', () => ({ prisma: db.prisma }));

const { forEachTransactionBatch, collectAllTransactions } = await import('./batch');

function makeRows(count: number, userId = 'user-a'): Row[] {
	// Distinct dates (descending as index grows) with zero-padded ids so (date desc, id desc)
	// gives a single deterministic total order — makes the expected scan order trivial to assert.
	return Array.from({ length: count }, (_, i) => ({
		id: `${userId}-tx-${String(count - i).padStart(6, '0')}`,
		date: new Date(2026, 0, count - i),
		label: `Transaction ${i}`,
		userId
	}));
}

describe('forEachTransactionBatch', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		db.rows.length = 0;
	});

	it('scans every row across several batches when batchSize forces multiple iterations', async () => {
		expect.assertions(3);

		db.rows.push(...makeRows(11));
		const batches: string[][] = [];

		await forEachTransactionBatch(
			{ userId: 'user-a' },
			{ id: true },
			(rows) => {
				batches.push(rows.map((r) => r.id));
			},
			3
		);

		const seen = batches.flat();
		expect(seen).toHaveLength(11);
		expect(new Set(seen).size).toBe(11); // no duplicates across batch boundaries
		expect(batches.map((ids) => ids.length)).toEqual([3, 3, 3, 2]);
	});

	it('lets another request in between two batches', async () => {
		db.rows.push(...makeRows(7));
		const { served } = otherRequests();
		const servedBefore: number[] = [];

		await forEachTransactionBatch(
			{ userId: 'user-a' },
			{ id: true },
			() => {
				servedBefore.push(served());
			},
			3
		);

		expect(servedBefore).toEqual([0, 1, 2]);
	});

	it('never requests more than batchSize rows per call, and the one it resumes from', async () => {
		expect.assertions(1);

		db.rows.push(...makeRows(11));
		const batchSize = 3;

		await forEachTransactionBatch({ userId: 'user-a' }, { id: true }, () => {}, batchSize);

		const calls = db.prisma.transaction.findMany.mock.calls as Array<[{ take: number }]>;
		expect(calls.every(([args]) => args.take <= batchSize + 1)).toBe(true);
	});

	it('stops scanning as soon as onBatch returns false, without requesting further batches', async () => {
		expect.assertions(2);

		db.rows.push(...makeRows(11));
		const seenBatches: string[][] = [];

		await forEachTransactionBatch(
			{ userId: 'user-a' },
			{ id: true },
			(rows) => {
				seenBatches.push(rows.map((r) => r.id));
				if (seenBatches.length === 2) return false;
			},
			3
		);

		expect(seenBatches).toHaveLength(2);
		// The first batch, then the two reads of the second.
		expect(db.prisma.transaction.findMany).toHaveBeenCalledTimes(3);
	});

	it('preserves the stable (date desc, id desc) order across batch boundaries', async () => {
		expect.assertions(1);

		db.rows.push(...makeRows(10));
		const seen: string[] = [];

		await forEachTransactionBatch(
			{ userId: 'user-a' },
			{ id: true },
			(rows) => {
				seen.push(...rows.map((r) => r.id));
			},
			4
		);

		// makeRows generates ids tx-000010 (most recent date) down to tx-000001 (oldest).
		const expectedOrder = Array.from(
			{ length: 10 },
			(_, i) => `user-a-tx-${String(10 - i).padStart(6, '0')}`
		);
		expect(seen).toEqual(expectedOrder);
	});

	it('calls onBatch exactly once with an empty result set skipped (returns immediately) when there is nothing to scan', async () => {
		expect.assertions(2);

		const onBatch = vi.fn();
		await forEachTransactionBatch({ userId: 'user-a' }, { id: true }, onBatch, 5);

		expect(onBatch).not.toHaveBeenCalled();
		expect(db.prisma.transaction.findMany).toHaveBeenCalledTimes(1);
	});

	/**
	 * The tenancy half, which this file could not see at all until the fake started applying `where`.
	 * Two owners, interleaved by date so the scan crosses between them inside every batch rather than
	 * finding one user's rows in a contiguous run.
	 */
	it('returns only the requested owner\u2019s rows, across every batch', async () => {
		expect.assertions(2);

		db.rows.push(...makeRows(6, 'user-a'), ...makeRows(6, 'user-b'));
		const seen: string[] = [];

		await forEachTransactionBatch(
			{ userId: 'user-a' },
			{ id: true },
			(rows) => {
				seen.push(...rows.map((r) => r.id));
			},
			2
		);

		// The property, named: nobody else's row is here. Asserted before the count, so a dropped
		// `where` fails saying whose rows leaked rather than reporting an arithmetic surprise.
		expect(seen.filter((id) => !id.startsWith('user-a-'))).toEqual([]);
		expect(seen).toHaveLength(6);
	});

	/**
	 * `order: 'asc'` is genuinely new production behaviour — `readTransactionsForRange` is the only
	 * caller that needs it — and nothing exercised it: every other test in this file pins the
	 * default `desc`, so an `order` that was accepted and then ignored would have shipped.
	 */
	it('walks ascending when asked to, across batch boundaries', async () => {
		expect.assertions(2);

		db.rows.push(...makeRows(10));
		const seen: string[] = [];

		await forEachTransactionBatch(
			{ userId: 'user-a' },
			{ id: true },
			(rows) => {
				seen.push(...rows.map((r) => r.id));
			},
			{ batchSize: 4, order: 'asc' }
		);

		const ascending = Array.from(
			{ length: 10 },
			(_, i) => `user-a-tx-${String(i + 1).padStart(6, '0')}`
		);
		expect(seen).toEqual(ascending);
		// Both keys, not just the first: a change that ordered by date ascending and left the id
		// tiebreak descending would still pass the array comparison above on these distinct dates.
		const calls = db.prisma.transaction.findMany.mock.calls as Array<
			[{ orderBy: Array<Record<string, string>> }]
		>;
		expect(
			calls.every(([args]) => JSON.stringify(args.orderBy) === '[{"date":"asc"},{"id":"asc"}]')
		).toBe(true);
	});

	/**
	 * `collectAllTransactions` had no direct test at all — it was exercised only transitively through
	 * a db-smoke suite, which is a slow and indirect place to learn that a helper drops a batch.
	 */
	it('collectAllTransactions materialises every batch, in order, for one owner', async () => {
		expect.assertions(2);

		db.rows.push(...makeRows(9, 'user-a'), ...makeRows(9, 'user-b'));

		const rows = await collectAllTransactions({ userId: 'user-a' }, { id: true }, { batchSize: 4 });

		expect(rows.map((row) => (row as { id: string }).id)).toEqual(
			Array.from({ length: 9 }, (_, i) => `user-a-tx-${String(9 - i).padStart(6, '0')}`)
		);
		const calls = db.prisma.transaction.findMany.mock.calls as Array<[{ take: number }]>;
		expect(calls.every(([{ take }]) => take <= 5)).toBe(true);
	});

	/**
	 * Prisma's cursor is an `OR` around a subquery. Over a whole range each batch walked the index from
	 * its first row (#1876), or sorted all that was left (#1959). So: a cursor over three days only, and
	 * past them one bound on the date, which replaces the caller's wider one.
	 */
	it.each([
		{ order: 'desc', days: [4, 6], past: { lt: 4 }, kept: { gte: 1 }, last: 5 },
		{ order: 'asc', days: [2, 4], past: { gt: 4 }, kept: { lt: 9 }, last: 3 }
	] as const)(
		'reads $order with a cursor over the days around a row, then past them',
		async (plan) => {
			db.rows.push(...makeRows(7));
			const at = (day: number) => new Date(2026, 0, day);
			const dated = (bounds: { [bound: string]: number | undefined }) =>
				Object.fromEntries(Object.entries(bounds).map(([key, day]) => [key, at(day ?? NaN)]));

			await forEachTransactionBatch(
				{ userId: 'user-a', date: { gte: at(1), lt: at(9) } },
				{ id: true },
				() => {},
				{ batchSize: 3, order: plan.order }
			);

			const calls = db.prisma.transaction.findMany.mock.calls as Array<
				[{ where: unknown; cursor?: { id: string } }]
			>;
			const [, [near], [beyond]] = calls;
			expect(near).toMatchObject({
				where: {
					AND: [
						{ userId: 'user-a', date: {} },
						{ date: { gte: at(plan.days[0]), lte: at(plan.days[1]) } }
					]
				},
				cursor: { id: `user-a-tx-00000${plan.last}` }
			});
			expect(beyond.cursor).toBeUndefined();
			expect(beyond.where).toEqual({
				AND: [{ userId: 'user-a', date: dated(plan.kept) }, { date: dated(plan.past) }]
			});
		}
	);

	it('drops a wider bound of the caller inside its AND too, and never one inside an OR', async () => {
		db.rows.push(...makeRows(7));
		const [from, to] = [new Date(2026, 0, 1), new Date(2026, 0, 9)];
		const either = { OR: [{ date: { lte: to } }] };
		await forEachTransactionBatch(
			{ AND: [{ userId: 'user-a', date: { gt: from, lte: to } }, either] },
			{ id: true },
			() => {},
			3
		);
		expect(db.prisma.transaction.findMany.mock.calls[2][0].where).toEqual({
			AND: [
				{ AND: [{ userId: 'user-a', date: { gt: from } }, either] },
				{ date: { lt: new Date(2026, 0, 4) } }
			]
		});
	});

	it('keeps a bound of the caller that is narrower than the days around a row', async () => {
		db.rows.push(...makeRows(7));
		const seen: string[] = [];
		const from = new Date(2026, 0, 5);
		await forEachTransactionBatch(
			{ userId: 'user-a', date: { gte: from } },
			{ id: true },
			(rows) => {
				seen.push(...rows.map((r) => r.id));
			},
			2
		);
		expect(seen).toEqual(['user-a-tx-000007', 'user-a-tx-000006', 'user-a-tx-000005']);
	});
});
