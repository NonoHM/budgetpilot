import type { Prisma } from '../database/types.ts';
import { toNullableMinorUnits } from '../database/minorUnits.ts';
import { getTransactionKind, type TransactionKind } from '$lib/domain/transaction';
import { allocateByCategory } from '$lib/domain/allocation';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { getEffectiveCategory } from '$lib/server/transactions/nature';
import { prisma } from '$lib/server/db';
import { transactionKindWhere } from '$lib/server/transactions/where';
import { sameDenomination, type Denomination } from '$lib/domain/money';
import { inTotalsCurrency } from '$lib/server/money/totalsCurrency';
import { convertRows, type Coverage } from '$lib/server/money/conversion';
import { collectAllTransactions } from '$lib/server/transactions/batch';

/**
 * The one place the app turns a stored row into income-or-expense.
 *
 * This function existed twice, byte-identically and privately, in routes/transactions/+page.server.ts
 * and routes/transactions/export/+server.ts, plus as an inlined ternary in at least three more
 * places. Both copies are now imports of this one.
 */
export function resolveTransactionType(transaction: {
	amountCents: number;
	type: string | null;
}): TransactionKind {
	return getTransactionKind({
		amountCents: transaction.amountCents,
		type:
			transaction.type === 'income' || transaction.type === 'expense' ? transaction.type : undefined
	});
}

export interface FilteredTotals {
	incomeCents: number;
	expenseCents: number;
}

/**
 * The category dimension of the active filter, when there is one.
 *
 * Passed EXPLICITLY rather than sniffed out of the `where`: a predicate is a set, not a question,
 * and inspecting one to guess which question produced it is how a fix stops applying the day the
 * predicate's shape changes. `undefined` means "no category dimension", which is a different
 * calculation, not a degenerate case of this one.
 */
export interface CategoryTotalsScope {
	/** Scopes the part's own category, so a category id is never trusted across accounts. */
	userId: string;
	/** The raw `?category=` value. Matched by folded key, like every other category read. */
	name: string;
}

/**
 * Σ|amountCents| over a predicate — the SQL half of `sumFilteredTotals`'s per-row `Math.abs`.
 *
 * TWO AGGREGATES, NOT ONE, AND THE DIFFERENCE IS A FALSE FIGURE ON SCREEN. This used to be a single
 * `_sum` with `Math.abs` applied to its RESULT, which is `|Σx|` and not `Σ|x|`. Those are the same
 * number only while every row in the bucket shares a stored sign, and they do not: `persist.ts`
 * stores `Math.abs(amountCents)` for every CSV import while a manually added transaction stores a
 * signed one, so any user who has done both holds an expense bucket containing rows of both signs,
 * and inside that bucket a positive-stored expense CANCELLED a negative-stored one.
 *
 * Measured on a seeded instance at `/transactions?type=expense`: the band read 99,47 € against a
 * true 399,47 €, short by exactly twice the 150,00 € of positive-stored magnitudes. The `?q=` path
 * beside it, which then went through `sumFilteredTotals`, was already exact — so two figures for one set
 * disagreed depending on whether the user had typed anything in the search box.
 *
 * Splitting the predicate by sign and SUBTRACTING the negative half is exact and needs no `ABS()`:
 * Σ|x| = Σ(x ≥ 0) − Σ(x < 0), and `Math.abs` never appears, so nothing here can be misread as the
 * `|Σx|` this replaces. Raw SQL with `SUM(ABS(...))` would be one query instead of two, and is
 * refused: it cannot compose with `buildTransactionWhere`'s predicate, which is the object every
 * other reader of this filter shares.
 *
 * The two halves run concurrently, so the added cost is a query rather than a round trip.
 */
async function sumTransactionMagnitudes(where: Prisma.TransactionWhereInput): Promise<number> {
	const [positive, negative] = await Promise.all([
		prisma.transaction.aggregate({
			where: { AND: [where, { amountCents: { gte: 0 } }] },
			_sum: { amountCents: true }
		}),
		prisma.transaction.aggregate({
			where: { AND: [where, { amountCents: { lt: 0 } }] },
			_sum: { amountCents: true }
		})
	]);

	// `toNullableMinorUnits` and not a plain read: an aggregate is one of the two shapes the
	// money-column extension does not reach, and it typechecks as `number` while returning a
	// `bigint`. Without this the subtraction throws "Cannot mix BigInt and other types" at run
	// time under a green `npm run check`. See server/database/moneyColumns.ts.
	const sumPositive =
		toNullableMinorUnits(positive._sum.amountCents, 'Transaction.amountCents') ?? 0;
	const sumNegative =
		toNullableMinorUnits(negative._sum.amountCents, 'Transaction.amountCents') ?? 0;
	return sumPositive - sumNegative;
}

/** `sumTransactionMagnitudes` over the parts table. Parts carry the PARENT ROW's stored sign
 *  (`replaceSplits` enforces it), so an imported répartition is stored entirely positive and the
 *  part aggregate cancels exactly the way the parent one did. */
async function sumSplitMagnitudes(where: Prisma.TransactionSplitWhereInput): Promise<number> {
	const [positive, negative] = await Promise.all([
		prisma.transactionSplit.aggregate({
			where: { AND: [where, { amountCents: { gte: 0 } }] },
			_sum: { amountCents: true }
		}),
		prisma.transactionSplit.aggregate({
			where: { AND: [where, { amountCents: { lt: 0 } }] },
			_sum: { amountCents: true }
		})
	]);

	// `toNullableMinorUnits` and not a plain read: an aggregate is one of the two shapes the
	// money-column extension does not reach, and it typechecks as `number` while returning a
	// `bigint`. Without this the subtraction throws "Cannot mix BigInt and other types" at run
	// time under a green `npm run check`. See server/database/moneyColumns.ts.
	const sumPositive =
		toNullableMinorUnits(positive._sum.amountCents, 'TransactionSplit.amountCents') ?? 0;
	const sumNegative =
		toNullableMinorUnits(negative._sum.amountCents, 'TransactionSplit.amountCents') ?? 0;
	return sumPositive - sumNegative;
}

export type KindCounts = Record<TransactionKind, number>;

/** What a scope holds in the totals currency, and how many rows it has beside it. */
export interface TransactionTally {
	/** Every row, whatever its currency. */
	count: number;
	/** The rows outside the totals currency: `computeForeignTotals` reads those, kinds included. */
	foreignCount: number;
	baseKinds: KindCounts;
	totals: FilteredTotals;
}

/**
 * Every figure the page needs about a whole scope, in three reads of it (#1917): a count, four sums,
 * the foreign count and the count of each kind were eight, 1.2 s for 1,000,000 rows on SQLite.
 *
 * Grouped by the stored `type` within one sign, a group is a single kind and a single sign: its
 * magnitude is its sum with that sign removed, so nothing cancels.
 */
export async function tallyTransactions(
	where: Prisma.TransactionWhereInput,
	currency: Denomination
): Promise<TransactionTally> {
	const inBase = inTotalsCurrency(currency);
	const bySign = (amountCents: { gte: 0 } | { lt: 0 }) =>
		prisma.transaction.groupBy({
			by: ['type'],
			where: { AND: [where, inBase, { amountCents }] },
			_count: { _all: true },
			_sum: { amountCents: true }
		});
	const [positive, negative, foreignCount] = await Promise.all([
		bySign({ gte: 0 }),
		bySign({ lt: 0 }),
		prisma.transaction.count({ where: { AND: [where, { NOT: inBase }] } })
	]);

	const tally: TransactionTally = {
		count: foreignCount,
		foreignCount,
		baseKinds: { income: 0, expense: 0 },
		totals: { incomeCents: 0, expenseCents: 0 }
	};
	for (const [sign, groups] of [
		[1, positive],
		[-1, negative]
	] as const) {
		for (const group of groups) {
			const kind = resolveTransactionType({ type: group.type, amountCents: sign });
			// `toNullableMinorUnits`: see sumTransactionMagnitudes.
			const sum = toNullableMinorUnits(group._sum.amountCents, 'Transaction.amountCents') ?? 0;
			tally.count += group._count._all;
			tally.baseKinds[kind] += group._count._all;
			tally.totals[`${kind}Cents`] += sign * sum;
		}
	}
	return tally;
}

/**
 * Income and expense magnitudes over the WHOLE filtered set, not the current page.
 *
 * A sum, not a policy: no nature is excluded. Every existing "spend by X" site in this codebase
 * encodes its own rule about which natures count, and the five of them disagree. This one answers
 * a narrower question, "what does the set I am looking at add up to", so it needs no rule at all.
 *
 * WITH A CATEGORY DIMENSION IT SUMS THE MATCHING PARTS, NOT THE PARENTS, and that is not a
 * refinement — it is the difference between a true figure and a false one. Blast-radius row 35
 * classified this site **P** because the sum invariant makes parent and parts identical; true only
 * while the filter carries no category. Take OD-1 and it stops being true: filter by Maison, see the
 * 80 € Carrefour row, and a parent-based total announces 80,00 € of Maison spending when 20,00 €
 * went there.
 *
 * The two branches are separate queries rather than one clever predicate because they answer
 * different questions: a répartie row's money is entirely in its parts (the remainder is
 * structurally zero — see amount-immutability.spec.ts), and an unsplit row's money is entirely in
 * its parent. Summing both over the same rows would be the double-count §2.2 names.
 */
export async function computeFilteredTotals(
	filterWhere: Prisma.TransactionWhereInput,
	currency: Denomination,
	categoryScope?: CategoryTotalsScope
): Promise<FilteredTotals> {
	// #313: a total is in ONE currency. The list beside this band keeps every row; this sums the
	// rows already in the totals pair, and `computeForeignTotals` adds the others converted (#1453).
	// The currency is a REQUIRED argument so no caller can sum the set without naming it.
	if (!categoryScope) return (await tallyTransactions(filterWhere, currency)).totals;
	const where: Prisma.TransactionWhereInput = { AND: [filterWhere, inTotalsCurrency(currency)] };

	// Bound before the closure below, so the narrowing survives into it.
	const scope = categoryScope;
	const nameKey = computeNameKey(scope.name);

	async function sumForKind(kind: TransactionKind): Promise<number> {
		const matchedOfKind: Prisma.TransactionWhereInput = {
			AND: [where, transactionKindWhere(kind)]
		};

		const [unsplit, parts] = await Promise.all([
			// `where` already carries the category disjunction, and for a row with no parts its
			// `splits: { some: ... }` branch is false — so this reduces to exactly "the effective
			// category matches", with no second copy of that expression here.
			sumTransactionMagnitudes({ AND: [matchedOfKind, { splits: { none: {} } }] }),
			// BOTH sides scoped, the rule tags/counts.ts states at length: the parent through
			// `where`'s own userId, and the part's category through its own userId conjunct. A foreign
			// key does not stop a part pointing at another account's category — only a scoped read does.
			//
			// The KIND comes from the parent (`matchedOfKind`), never from the part's sign: a part has
			// no type of its own, and `allocationsOf` gives every allocation its transaction's kind.
			sumSplitMagnitudes({
				category: { is: { userId: scope.userId, nameKey } },
				transaction: matchedOfKind
			})
		]);

		return unsplit + parts;
	}

	const [incomeCents, expenseCents] = await Promise.all([
		sumForKind('income'),
		sumForKind('expense')
	]);
	return { incomeCents, expenseCents };
}

/** The columns sumFilteredTotals needs. Nothing here is optional, deliberately: a caller that
 *  selected the amount and forgot the parts would silently report a répartie row's whole total
 *  under whichever category the filter named. */
export interface TransactionRowForTotals {
	amountCents: number;
	/** #313: rows in another pair than the totals pair are not added (#1451: the exponent too). */
	currency: string;
	exponent: number;
	type: string | null;
	manualCategory: string | null;
	category: { name: string } | null;
	splits: Array<{ amountCents: number; category: { name: string } }>;
}

/**
 * The result of narrowing an already-flattened allocation list to the ones matching a folded
 * category key — `allocateByCategory`'s own output for a row's amount (this file), or
 * `mapTransactionAllocations`'s richer, nature-bearing output for a list row's DISPLAY (see
 * `+page.server.ts`). One shape, two callers, so a transaction list row and the filtered-totals
 * band read the matched amount from the SAME computation: PR5's "Σ rows ≡ band" is a theorem, not
 * a hope kept true by two copies that happen to agree today. Since #313 it holds over the rows in
 * the totals currency: a row in another currency stays in the list, is left out of the band, and
 * the page counts it. See CLAUDE.md's recorded incident
 * where a spec retyped `manualCategory ?? category.name` and drifted by the sentinel fallback.
 */
export interface MatchedAllocation<T> {
	/** The heaviest matching entry — DOMINANT by magnitude, ties to the earliest — for display:
	 *  which category/nature a row under a category filter shows. Same tie rule as
	 *  `splitIndicatorOf`, applied to the narrower set that matched instead of to the whole row. */
	entry: T;
	/** Unsigned sum of every matching entry's magnitude (two parts filed under the same category
	 *  both count). What `sumFilteredTotals` adds into its income/expense bucket; a row applies its
	 *  own kind's sign to it before display, since a signed sum of the raw entries would let a
	 *  hand-forged pair of opposite-sign parts in one category silently cancel instead of add. */
	amountCentsAbs: number;
}

/**
 * `null` when nothing in `allocations` matches `nameKey` — a row a category filter should never
 * have matched in the first place (see the `?category=` identity-match case documented on
 * `computeFilteredTotals` above, where the parent's own category matches but no part's money did).
 */
export function pickMatchedAllocation<T extends { category: string; amountCents: number }>(
	allocations: ReadonlyArray<T>,
	nameKey: string
): MatchedAllocation<T> | null {
	const matches = allocations.filter((entry) => computeNameKey(entry.category) === nameKey);
	if (matches.length === 0) return null;

	let dominant = matches[0];
	let amountCentsAbs = 0;
	for (const entry of matches) {
		amountCentsAbs += Math.abs(entry.amountCents);
		if (Math.abs(entry.amountCents) > Math.abs(dominant.amountCents)) dominant = entry;
	}
	return { entry: dominant, amountCentsAbs };
}

/** What a row counts for, unsigned: its amount, or under a category filter the part filed there. */
export function matchedMagnitude(row: TransactionRowForTotals, nameKey: string | null): number {
	if (nameKey === null) return Math.abs(row.amountCents);
	const allocations = allocateByCategory(
		{ category: getEffectiveCategory(row), amountCents: row.amountCents },
		row.splits.map((split) => ({
			category: split.category.name,
			amountCents: split.amountCents
		}))
	);
	return pickMatchedAllocation(allocations, nameKey)?.amountCentsAbs ?? 0;
}

/**
 * In-memory counterpart, for a regular expression, whose matching happens in JS on rows already
 * loaded. The two must agree; totals.spec.ts pins them against the same fixture, and
 * totals.db-smoke.ts runs the pair against every engine.
 *
 * The allocation half descends from `allocateByCategory` rather than restating the remainder rule,
 * so this side of the pair cannot drift from the definition the rest of the app reads money through.
 * The SQL side above is genuinely independent — columns and relation filters, not a JS expression —
 * which is what makes the agreement test worth running.
 */
export function sumFilteredTotals(
	rows: ReadonlyArray<TransactionRowForTotals>,
	currency: Denomination,
	categoryName?: string
): FilteredTotals {
	const nameKey = categoryName ? computeNameKey(categoryName) : null;
	let incomeCents = 0;
	let expenseCents = 0;

	for (const row of rows) {
		// Same guard as `computeFilteredTotals`'s `{ currency }` conjunct, so the pair stays twins.
		if (!sameDenomination(row, currency)) continue;
		// The parent's kind governs every one of its allocations.
		const kind = resolveTransactionType(row);
		const contribution = matchedMagnitude(row, nameKey);

		if (kind === 'income') incomeCents += contribution;
		else expenseCents += contribution;
	}

	return { incomeCents, expenseCents };
}

/** Foreign rows read in one query, five columns each: about 0.2 s at most, then batches take over. */
const READ_AT_ONCE = 50_000;

/**
 * Without a category no part is needed, and with no order every column comes from one index (#1917).
 * Newest first, 20,000 rows among 1,000,000 took 3.5 s on SQLite: it walked the dates and opened
 * each of the member's rows to find them.
 */
async function sumForeignAtOnce(
	userId: string,
	where: Prisma.TransactionWhereInput,
	currency: Denomination
): Promise<ForeignTotals> {
	const rows = await prisma.transaction.findMany({
		where,
		select: { date: true, amountCents: true, currency: true, exponent: true, type: true }
	});
	const { rows: inBase, coverage } = await convertRows(userId, rows, currency);
	const totals = { incomeCents: 0, expenseCents: 0 };
	for (const row of inBase) {
		totals[`${resolveTransactionType(row)}Cents`] += Math.abs(row.amountCents);
	}
	return { totals, coverage, kinds: countKinds(rows) };
}

export interface ForeignTotals {
	totals: FilteredTotals;
	coverage: Coverage;
	/** Every foreign row, those left out of the totals for want of a rate included. */
	kinds: KindCounts;
}

export function countKinds(
	rows: readonly { amountCents: number; type: string | null }[]
): KindCounts {
	const kinds = { income: 0, expense: 0 };
	for (const row of rows) kinds[resolveTransactionType(row)] += 1;
	return kinds;
}

/**
 * The other half of the band (#1453): the rows of `filterWhere` in another currency, converted into
 * `currency` at their date and summed by the in-memory twin, plus what was converted or left out
 * for the notice. One read serves the figure and the count, through the same predicate.
 * Foreign rows are few next to the base ones, so they are read rather than aggregated: an
 * aggregate cannot apply a rate per date.
 */
export async function computeForeignTotals(
	userId: string,
	filterWhere: Prisma.TransactionWhereInput,
	currency: Denomination,
	categoryName?: string,
	/** `foreignCount` of a tally over the same `filterWhere`, when the caller has one. */
	knownCount?: number
): Promise<ForeignTotals> {
	const where = { AND: [{ userId }, filterWhere, { NOT: inTotalsCurrency(currency) }] };
	// Counted first, from an index alone: the scan below goes through the rows by date, so with no
	// foreign row to find it read the whole history, 2.5 s for 1,000,000 rows on SQLite (#1900).
	const foreign = knownCount ?? (await prisma.transaction.count({ where }));
	if (foreign > 0 && foreign <= READ_AT_ONCE && !categoryName) {
		return sumForeignAtOnce(userId, where, currency);
	}
	// Batched: the `splits` relation is resolved with one host parameter per parent row, which
	// SQLite refuses past its cap (see collectAllTransactions), and no read here is unbounded.
	const rows =
		foreign === 0
			? []
			: await collectAllTransactions(where, {
					date: true,
					amountCents: true,
					currency: true,
					exponent: true,
					type: true,
					manualCategory: true,
					category: { select: { name: true } },
					splits: {
						select: { amountCents: true, category: { select: { name: true } } },
						orderBy: { position: 'asc' }
					}
				});
	const { rows: inBase, coverage } = await convertRows(userId, rows, currency);
	return {
		totals: sumFilteredTotals(inBase, currency, categoryName),
		coverage,
		kinds: countKinds(rows)
	};
}
