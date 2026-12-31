import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { describe, it, expect } from 'vitest';
import { prisma } from '$lib/server/db';
import {
	resolveTransactionType,
	computeFilteredTotals,
	computeForeignTotals,
	sumFilteredTotals,
	tallyTransactions
} from './totals';
import { buildTransactionWhere, transactionKindWhere } from './where';
import { replaceSplits } from './splits';
import { computeNameKey } from '$lib/server/naming/nameKey';

/**
 * The SQL predicate and the TypeScript function must agree, on every engine, over every shape a
 * row can take. They have no shared implementation, so nothing but this stops them drifting.
 *
 * Modelled on the feedsCashFlowProjection anti-drift test from #97, and required here for the
 * reason CLAUDE.md gives under "Unit tests cannot see a wrong SQL predicate": a fixture-injected
 * unit test replaces the very SQL in question. `NULL NOT IN (...)` in particular is unknown, not
 * true, and no vitest fixture can show that.
 *
 * See vitest.db.config.ts for how to run it.
 */

// Same refusal as crossProvider.db-smoke.ts and prune.db-smoke.ts, for the same reason: the app's
// client falls back to `file:./dev.db`, a developer's real local database, and this suite writes
// and deletes rows.
if (!process.env.DATABASE_URL) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL (and DATABASE_PROVIDER for a server ' +
			'engine) to a throwaway database explicitly. It refuses to fall back to the default local ' +
			'SQLite file.'
	);
}

if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error(
		'DATABASE_URL points at dev.db, the default local development database. Point it at a ' +
			'throwaway database instead.'
	);
}

const TYPES = ['income', 'expense', null, 'other'] as const;
const AMOUNTS = [-1, 0, 1] as const;

async function seedUser() {
	const user = await prisma.user.create({
		data: {
			email: `totals-smoke-${crypto.randomUUID()}@budgetpilot.invalid`,
			// Not a hash of anything, and never used to authenticate: nothing in this suite logs in.
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	});
	const account = await prisma.account.create({
		data: { ...DEFAULT_DENOMINATION, userId: user.id, name: 'Totals smoke account' },
		select: { id: true }
	});
	const category = await prisma.category.create({
		data: { userId: user.id, name: 'Totals smoke category' },
		select: { id: true }
	});
	return { userId: user.id, accountId: account.id, categoryId: category.id };
}

describe('transaction kind predicate', () => {
	it('agrees with resolveTransactionType over the full type x sign matrix', async () => {
		const { userId, accountId, categoryId } = await seedUser();

		const rows = TYPES.flatMap((type) =>
			AMOUNTS.map((amountCents) => ({
				...DEFAULT_DENOMINATION,
				userId,
				accountId,
				categoryId,
				date: new Date('2026-07-01T00:00:00.000Z'),
				label: `${type}-${amountCents}`,
				amountCents,
				type,
				source: 'manual'
			}))
		);
		await prisma.transaction.createMany({ data: rows });
		expect(rows).toHaveLength(12);

		for (const kind of ['income', 'expense'] as const) {
			const matched = await prisma.transaction.findMany({
				where: { AND: [{ userId }, transactionKindWhere(kind)] },
				select: { label: true, amountCents: true, type: true }
			});
			const expected = rows
				.filter((row) => resolveTransactionType(row) === kind)
				.map((row) => row.label)
				.sort();

			expect(matched.map((row) => row.label).sort()).toEqual(expected);
		}

		// Every row lands in exactly one bucket: no row is counted twice, and none is dropped.
		const incomeCount = await prisma.transaction.count({
			where: { AND: [{ userId }, transactionKindWhere('income')] }
		});
		const expenseCount = await prisma.transaction.count({
			where: { AND: [{ userId }, transactionKindWhere('expense')] }
		});
		expect(incomeCount + expenseCount).toBe(rows.length);

		await prisma.user.delete({ where: { id: userId } });
	}, 60_000);

	// #1343. The « Income » and « Expenses » filters on /transactions go through
	// buildTransactionWhere, not through the predicate above. A plain `type` equality there drops
	// the rows whose kind comes from the sign (a null or unknown stored type), so the list and its
	// band total disagree with every other figure. Separates « the list filter classifies like
	// resolveTransactionType » from « the list filter reads the column »: on the matrix the second
	// lists 3 rows per kind where the first lists 7 income (a zero amount is income) and 5 expense.
	it('the list filter agrees with resolveTransactionType over the same matrix (#1343)', async () => {
		const { userId, accountId, categoryId } = await seedUser();
		const rows = TYPES.flatMap((type) =>
			AMOUNTS.map((amountCents) => ({
				...DEFAULT_DENOMINATION,
				userId,
				accountId,
				categoryId,
				date: new Date('2026-07-01T00:00:00.000Z'),
				label: `${type}-${amountCents}`,
				amountCents,
				type,
				source: 'manual'
			}))
		);
		await prisma.transaction.createMany({ data: rows });

		for (const kind of ['income', 'expense'] as const) {
			const where = buildTransactionWhere({ userId, type: kind, category: '', importBatchId: '' });
			const listed = await prisma.transaction.findMany({ where, select: { label: true } });
			const expected = rows
				.filter((row) => resolveTransactionType(row) === kind)
				.map((row) => row.label)
				.sort();

			expect(listed.map((row) => row.label).sort()).toEqual(expected);
		}

		await prisma.user.delete({ where: { id: userId } });
	}, 60_000);

	// #1343, the composition on a real engine. The kind and the category filter are both OR-shaped,
	// so one assigned over the other still type-checks and leaves the unit shape tests as the only
	// witness. Separates « kind AND category » from « category alone » (the untyped inflow in Loyer
	// is listed) and from « kind alone » (the untyped outflow in Maison is listed).
	it('the list filter ANDs the kind with the category filter (#1343)', async () => {
		const { userId, accountId } = await seedUser();
		const [loyer, maison] = await Promise.all(
			['Loyer', 'Maison'].map((name) =>
				prisma.category.create({
					data: { userId, name, nameKey: computeNameKey(name) },
					select: { id: true }
				})
			)
		);
		const base = {
			...DEFAULT_DENOMINATION,
			userId,
			accountId,
			date: new Date('2026-07-01T00:00:00.000Z'),
			source: 'manual'
		};
		await prisma.transaction.createMany({
			data: [
				{
					...base,
					categoryId: loyer.id,
					label: 'loyer-untyped-out',
					amountCents: -100,
					type: null
				},
				{
					...base,
					categoryId: loyer.id,
					label: 'loyer-typed-out',
					amountCents: -400,
					type: 'expense'
				},
				{ ...base, categoryId: loyer.id, label: 'loyer-untyped-in', amountCents: 300, type: null },
				{
					...base,
					categoryId: maison.id,
					label: 'maison-untyped-out',
					amountCents: -200,
					type: null
				}
			]
		});

		const where = buildTransactionWhere({
			userId,
			type: 'expense',
			category: 'Loyer',
			importBatchId: ''
		});
		const listed = await prisma.transaction.findMany({ where, select: { label: true } });

		expect(listed.map((row) => row.label).sort()).toEqual(['loyer-typed-out', 'loyer-untyped-out']);

		await prisma.user.delete({ where: { id: userId } });
	}, 60_000);
});

/**
 * The category branch of computeFilteredTotals, which is SQL and therefore unprovable in a unit
 * test: a fixture-injected mock replaces the very aggregate under test. The absolute figure is what
 * matters here — 20,00 €, not "the same as the other implementation" — because the two
 * implementations could agree on 80,00 € and both be wrong, which is the anti-drift trap CLAUDE.md
 * records. The agreement assertion is a second, weaker check on top of it.
 */
describe('filtered totals with a category dimension', () => {
	it('sums the matching PARTS, not the parents, and agrees with the in-memory twin', async () => {
		const { userId, accountId } = await seedUser();
		const [food, home] = await Promise.all([
			prisma.category.create({
				data: { userId, name: 'Alimentation', nameKey: computeNameKey('Alimentation') },
				select: { id: true }
			}),
			prisma.category.create({
				data: { userId, name: 'Maison', nameKey: computeNameKey('Maison') },
				select: { id: true }
			})
		]);

		// The canonical case, plus an UNSPLIT row in Maison. Without the second row the assertion
		// could not distinguish "sums the parts" from "sums nothing at all for a répartie row".
		const split = await prisma.transaction.create({
			data: {
				...DEFAULT_DENOMINATION,
				userId,
				accountId,
				categoryId: food.id,
				date: new Date('2026-07-01T00:00:00.000Z'),
				label: 'Carrefour Market',
				amountCents: -8_000,
				type: 'expense',
				source: 'manual'
			},
			select: { id: true }
		});
		await prisma.transaction.create({
			data: {
				...DEFAULT_DENOMINATION,
				userId,
				accountId,
				categoryId: home.id,
				date: new Date('2026-07-02T00:00:00.000Z'),
				label: 'Quincaillerie',
				amountCents: -1_500,
				type: 'expense',
				source: 'manual'
			}
		});
		const replaced = await replaceSplits(userId, split.id, [
			{ categoryId: food.id, amountCents: -6_000 },
			{ categoryId: home.id, amountCents: -2_000 }
		]);
		expect(replaced).toEqual({ ok: true });

		const whereMaison = buildTransactionWhere({
			userId,
			type: 'all',
			category: 'Maison',
			importBatchId: ''
		});

		// OD-1: the répartie row is MATCHED by ?category=Maison even though its parent is
		// Alimentation. Asserted first, because the total below is only interesting if the row it
		// must not over-count is actually in the set.
		const matched = await prisma.transaction.findMany({
			where: whereMaison,
			select: { id: true, label: true }
		});
		expect(matched.map((row) => row.label).sort()).toEqual(['Carrefour Market', 'Quincaillerie']);

		// 2000 from the part + 1500 from the unsplit row. A parent-based total reads 9500.
		expect(
			await computeFilteredTotals(whereMaison, DEFAULT_DENOMINATION, { userId, name: 'Maison' })
		).toEqual({
			incomeCents: 0,
			expenseCents: 3_500
		});

		// And the in-memory twin of a regular expression, over the same rows, must return the same figure.
		const rows = await prisma.transaction.findMany({
			where: whereMaison,
			select: {
				amountCents: true,
				currency: true,
				exponent: true,
				type: true,
				manualCategory: true,
				category: { select: { name: true } },
				splits: { select: { amountCents: true, category: { select: { name: true } } } }
			}
		});
		expect(sumFilteredTotals(rows, DEFAULT_DENOMINATION, 'Maison')).toEqual({
			incomeCents: 0,
			expenseCents: 3_500
		});

		// With NO category dimension both paths report the parents, unchanged — the property that
		// keeps every figure outside this feature still.
		const whereAll = buildTransactionWhere({
			userId,
			type: 'all',
			category: '',
			importBatchId: ''
		});
		expect(await computeFilteredTotals(whereAll, DEFAULT_DENOMINATION)).toEqual({
			incomeCents: 0,
			expenseCents: 9_500
		});

		// A category the parent carries and no part does: matched on identity, contributing nothing.
		await prisma.transaction.create({
			data: {
				...DEFAULT_DENOMINATION,
				userId,
				accountId,
				categoryId: home.id,
				date: new Date('2026-07-03T00:00:00.000Z'),
				label: 'Meuble reparti',
				amountCents: -4_000,
				type: 'expense',
				source: 'manual'
			},
			select: { id: true }
		});
		const parentOnly = await prisma.transaction.findFirst({
			where: { userId, label: 'Meuble reparti' },
			select: { id: true }
		});
		await replaceSplits(userId, parentOnly!.id, [
			{ categoryId: food.id, amountCents: -3_000 },
			{ categoryId: food.id, amountCents: -1_000 }
		]);
		expect(
			await computeFilteredTotals(whereMaison, DEFAULT_DENOMINATION, { userId, name: 'Maison' })
		).toEqual({
			incomeCents: 0,
			expenseCents: 3_500
		});

		await prisma.transaction.deleteMany({ where: { userId } });
		await prisma.user.delete({ where: { id: userId } });
	}, 60_000);
});

/**
 * MIXED STORED SIGNS INSIDE ONE BUCKET — the condition every other fixture in this file removes.
 *
 * `import/persist.ts:317` stores `Math.abs(amountCents)` and puts the direction in `type`, while a
 * manually added transaction stores a signed amount. So any user who has both imported a CSV and
 * added a transaction by hand holds an expense bucket containing positive AND negative rows, and
 * that is the app's primary data-entry path, not an edge case.
 *
 * `computeFilteredTotals` used to `_sum` first and `Math.abs` last, so inside one bucket a
 * positive-stored expense CANCELLED a negative-stored one. `sumFilteredTotals` takes the magnitude
 * PER ROW and never cancels. The two are supposed to agree and did not — and the agreement suite
 * could not see it, because every fixture above is uniformly negative. That is CLAUDE.md's own
 * entry: a fixture that holds still is not a neutral fixture, it is a fixture that has removed the
 * conditions under which the bug happens.
 *
 * Measured on a seeded instance before the fix, at `/transactions?type=expense`: the band read
 * 99,47 € where the truth is 399,47 €, under-reporting by 300,00 € — exactly twice the 150,00 € of
 * positive-stored magnitudes. The figures below reproduce that arithmetic.
 */
describe('filtered totals over mixed stored signs', () => {
	it('sums magnitudes rather than cancelling, and agrees with the in-memory twin', async () => {
		const { userId, accountId, categoryId } = await seedUser();

		// -249,47 € of ordinary signed expenses, plus the two positive-stored imported ones
		// (90,00 € and 60,00 €). Σ signed = -99,47 €; Σ magnitudes = 399,47 € — the measured pair.
		const rows = [
			{ label: 'Loyer', amountCents: -18_000, type: 'expense' },
			{ label: 'Assurance', amountCents: -6_947, type: 'expense' },
			{ label: 'EDF FACTURE', amountCents: 9_000, type: 'expense' },
			{ label: 'COURSES DIVERSES', amountCents: 6_000, type: 'expense' },
			{ label: 'Salaire', amountCents: 250_000, type: 'income' },
			// An income stored as a NEGATIVE magnitude, the mirror case: the same cancellation in the
			// other bucket, and the sign that a fixture built from expenses alone never exercises.
			{ label: 'Remboursement', amountCents: -40_000, type: 'income' }
		];
		await prisma.transaction.createMany({
			data: rows.map((row, index) => ({
				...DEFAULT_DENOMINATION,
				userId,
				accountId,
				categoryId,
				date: new Date(`2026-07-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`),
				label: row.label,
				amountCents: row.amountCents,
				type: row.type,
				source: 'csv'
			}))
		});

		const whereAll = buildTransactionWhere({
			userId,
			type: 'all',
			category: '',
			importBatchId: ''
		});
		// The URL the defect was measured on.
		const whereExpense = buildTransactionWhere({
			userId,
			type: 'expense',
			category: '',
			importBatchId: ''
		});

		// THE MEASURED PAIR. Σ|expense| = 18000 + 6947 + 9000 + 6000 = 39947 — the band reads
		// 399,47 €. The cancelling implementation answered |−24947 + 15000| = 9947, i.e. 99,47 €,
		// short by exactly twice the 150,00 € of positive-stored magnitudes.
		expect(await computeFilteredTotals(whereExpense, DEFAULT_DENOMINATION)).toEqual({
			incomeCents: 0,
			expenseCents: 39_947
		});

		// ABSOLUTE first, over the unfiltered set. Σ|income| = 250000 + 40000 = 290000; the same
		// cancellation in the other bucket answered 210000, so the mirror sign is covered too.
		expect(await computeFilteredTotals(whereAll, DEFAULT_DENOMINATION)).toEqual({
			incomeCents: 290_000,
			expenseCents: 39_947
		});

		// Then the agreement, which is the weaker of the two checks and is stated second on purpose.
		const loaded = await prisma.transaction.findMany({
			where: whereAll,
			select: {
				amountCents: true,
				currency: true,
				exponent: true,
				type: true,
				manualCategory: true,
				category: { select: { name: true } },
				splits: { select: { amountCents: true, category: { select: { name: true } } } }
			}
		});
		expect(sumFilteredTotals(loaded, DEFAULT_DENOMINATION)).toEqual(
			await computeFilteredTotals(whereAll, DEFAULT_DENOMINATION)
		);

		await prisma.transaction.deleteMany({ where: { userId } });
		await prisma.user.delete({ where: { id: userId } });
	}, 60_000);

	it('does not cancel inside the CATEGORY branch either, on parents or on parts', async () => {
		const { userId, accountId } = await seedUser();
		const [food, home] = await Promise.all([
			prisma.category.create({
				data: { userId, name: 'Alimentation', nameKey: computeNameKey('Alimentation') },
				select: { id: true }
			}),
			prisma.category.create({
				data: { userId, name: 'Maison', nameKey: computeNameKey('Maison') },
				select: { id: true }
			})
		]);

		// Two répartitions of opposite STORED sign, both expenses. `replaceSplits` requires each part
		// to carry the parent ROW's sign, so an imported répartition is stored entirely positive —
		// which means the part aggregate cancels exactly as the parent one did.
		const imported = await prisma.transaction.create({
			data: {
				...DEFAULT_DENOMINATION,
				userId,
				accountId,
				categoryId: food.id,
				date: new Date('2026-07-01T00:00:00.000Z'),
				label: 'Carrefour importe',
				amountCents: 8_000,
				type: 'expense',
				source: 'csv'
			},
			select: { id: true }
		});
		const manual = await prisma.transaction.create({
			data: {
				...DEFAULT_DENOMINATION,
				userId,
				accountId,
				categoryId: food.id,
				date: new Date('2026-07-02T00:00:00.000Z'),
				label: 'Carrefour saisi',
				amountCents: -5_000,
				type: 'expense',
				source: 'manual'
			},
			select: { id: true }
		});
		expect(
			await replaceSplits(userId, imported.id, [
				{ categoryId: food.id, amountCents: 6_000 },
				{ categoryId: home.id, amountCents: 2_000 }
			])
		).toEqual({ ok: true });
		expect(
			await replaceSplits(userId, manual.id, [
				{ categoryId: food.id, amountCents: -4_000 },
				{ categoryId: home.id, amountCents: -1_000 }
			])
		).toEqual({ ok: true });

		// Unsplit rows in Maison, one of each stored sign, so the parent aggregate mixes too.
		await prisma.transaction.createMany({
			data: [
				{
					...DEFAULT_DENOMINATION,
					userId,
					accountId,
					categoryId: home.id,
					date: new Date('2026-07-03T00:00:00.000Z'),
					label: 'Quincaillerie importee',
					amountCents: 1_500,
					type: 'expense',
					source: 'csv'
				},
				{
					...DEFAULT_DENOMINATION,
					userId,
					accountId,
					categoryId: home.id,
					date: new Date('2026-07-04T00:00:00.000Z'),
					label: 'Quincaillerie saisie',
					amountCents: -700,
					type: 'expense',
					source: 'manual'
				}
			]
		});

		const whereMaison = buildTransactionWhere({
			userId,
			type: 'all',
			category: 'Maison',
			importBatchId: ''
		});

		// Parts: 2000 + 1000. Unsplit parents: 1500 + 700. Total 5200. Cancelling answers
		// |2000 - 1000| + |1500 - 700| = 1800.
		expect(
			await computeFilteredTotals(whereMaison, DEFAULT_DENOMINATION, { userId, name: 'Maison' })
		).toEqual({
			incomeCents: 0,
			expenseCents: 5_200
		});

		const loaded = await prisma.transaction.findMany({
			where: whereMaison,
			select: {
				amountCents: true,
				currency: true,
				exponent: true,
				type: true,
				manualCategory: true,
				category: { select: { name: true } },
				splits: { select: { amountCents: true, category: { select: { name: true } } } }
			}
		});
		expect(sumFilteredTotals(loaded, DEFAULT_DENOMINATION, 'Maison')).toEqual(
			await computeFilteredTotals(whereMaison, DEFAULT_DENOMINATION, { userId, name: 'Maison' })
		);

		await prisma.transaction.deleteMany({ where: { userId } });
		await prisma.user.delete({ where: { id: userId } });
	}, 60_000);
});

/**
 * #1917: one grouped read stands for the count, the sums, the foreign count and the count of each
 * kind. Checked against the rows themselves, over every type, sign and currency, because a group
 * that mixed two signs or two kinds would still add up to a plausible figure.
 */
describe('tallyTransactions', () => {
	it('gives what the rows add up to, for the whole history and inside a filter', async () => {
		const mine = await seedUser();
		const other = await seedUser();
		const foreign = { currency: 'USD', exponent: 2 };
		const shapes = [DEFAULT_DENOMINATION, foreign].flatMap((denomination, d) =>
			TYPES.flatMap((type) =>
				[-300, -1, 0, 1, 7000].map((amountCents) => ({
					...denomination,
					type,
					// Another figure per currency, so a row summed on the wrong side shows.
					amountCents: amountCents * (d + 1)
				}))
			)
		);
		for (const { userId, accountId, categoryId } of [mine, other]) {
			await prisma.transaction.createMany({
				data: shapes.map((shape, index) => ({
					...shape,
					userId,
					accountId,
					categoryId,
					date: new Date(Date.UTC(2026, 6, 1 + (index % 28))),
					label: `tally ${index}`,
					source: 'manual'
				}))
			});
		}

		for (const type of ['all', 'income', 'expense'] as const) {
			const where = buildTransactionWhere({
				userId: mine.userId,
				type,
				category: '',
				importBatchId: '',
				from: new Date('2026-07-03T00:00:00.000Z')
			});
			const rows = await prisma.transaction.findMany({
				where,
				select: { amountCents: true, type: true, currency: true }
			});
			expect(rows.length).toBeGreaterThan(5);
			const kinds = (currency: string) => {
				const inIt = rows.filter((row) => row.currency === currency).map(resolveTransactionType);
				const income = inIt.filter((kind) => kind === 'income').length;
				return { income, expense: inIt.length - income };
			};
			const sum = (wanted: string) =>
				rows
					.filter((row) => row.currency === 'EUR' && resolveTransactionType(row) === wanted)
					.reduce((total, row) => total + Math.abs(row.amountCents), 0);

			expect(await tallyTransactions(where, DEFAULT_DENOMINATION), type).toEqual({
				count: rows.length,
				baseKinds: kinds('EUR'),
				foreignCount: rows.filter((row) => row.currency === 'USD').length,
				totals: { incomeCents: sum('income'), expenseCents: sum('expense') }
			});

			// No rate here: every dollar row is left out of the sums, and still counted.
			const foreign = await computeForeignTotals(mine.userId, where, DEFAULT_DENOMINATION);
			expect(foreign.kinds, type).toEqual(kinds('USD'));
			expect(foreign.totals, type).toEqual({ incomeCents: 0, expenseCents: 0 });
		}

		for (const { userId } of [mine, other]) {
			await prisma.transaction.deleteMany({ where: { userId } });
			await prisma.user.delete({ where: { id: userId } });
		}
	}, 60_000);

	it('adds only the matching part of a foreign row under a category', async () => {
		const { userId, accountId, categoryId } = await seedUser();
		const name = 'Maison';
		const maison = await prisma.category.create({
			data: { userId, name, nameKey: computeNameKey(name) },
			select: { id: true }
		});
		const date = new Date('2026-07-05T00:00:00.000Z');
		await prisma.memberRate.create({ data: { userId, currency: 'USD', date, rate: '2' } });
		const { id } = await prisma.transaction.create({
			data: {
				userId,
				accountId,
				categoryId,
				date,
				label: 'tally split',
				amountCents: -10_000,
				currency: 'USD',
				exponent: 2,
				type: 'expense',
				source: 'manual'
			},
			select: { id: true }
		});
		expect(
			await replaceSplits(userId, id, [
				{ categoryId: maison.id, amountCents: -3_000 },
				{ categoryId, amountCents: -7_000 }
			])
		).toEqual({ ok: true });
		const read = (category: string) =>
			computeForeignTotals(
				userId,
				buildTransactionWhere({ userId, type: 'all', category, importBatchId: '' }),
				DEFAULT_DENOMINATION,
				category
			);

		// Two dollars to a euro: the whole row is 50 €, the part 15 €.
		expect((await read('')).totals.expenseCents).toBe(5_000);
		expect((await read(name)).totals.expenseCents).toBe(1_500);

		await prisma.transaction.deleteMany({ where: { userId } });
		await prisma.user.delete({ where: { id: userId } });
	}, 60_000);
});
