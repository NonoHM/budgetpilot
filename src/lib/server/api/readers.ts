import { leftOutOf } from '$lib/domain/leftOut';
import { computeNetWorthTotal } from '$lib/domain/netWorth';
import { money, toDecimalString, type Denomination } from '$lib/domain/money';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { isRuleDirection, isStoredRuleDirection } from '$lib/domain/ruleConditions';
import { isTagColorToken } from '$lib/domain/tags';
import { applyKindSign, getTransactionKind, STORABLE_YEARS } from '$lib/domain/transaction';
import { displayAccountName } from '$lib/server/accounts/projection';
import type { ApiCaller } from '$lib/server/auth/accessTokens';
import { readBudgetMonth } from '$lib/server/budget/month';
import { isRuleTargetLive, readCategoryNameKeys } from '$lib/server/categories/references';
import { normalizeForMatch } from '$lib/domain/normalize';
import { exclusiveEndOf } from '$lib/server/date-range';
import { prisma } from '$lib/server/db';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { convertBalances } from '$lib/server/money/conversion';
import { totalsCurrency } from '$lib/server/money/totalsCurrency';
import { readNetWorthAccounts, readNetWorthSeries } from '$lib/server/net-worth/service';
import { viewSavingsGoals } from '$lib/server/savings-goals/service';
import {
	buildCategoryNatureMap,
	EFFECTIVE_CATEGORY_SELECT,
	mapTransactionAllocations,
	mapTransactionWithNature,
	readCategoryNatureMappings
} from '$lib/server/transactions/nature';
import { normalizeId } from '$lib/server/transactions/where';
import type { ApiAnswer, ApiQuery } from './contract';
import { ApiRefusal } from './problem';

/**
 * What each API route reads (#1523). Every query is scoped by `caller.userId`, which the gate took
 * from the token's row. A figure added up from rows (spent, carried, net worth) comes from the
 * function its page calls, so the two cannot disagree.
 */

const decimal = (cents: number, { currency, exponent }: Denomination) =>
	toDecimalString(money(cents, currency, exponent));

export async function readAccounts({ userId }: ApiCaller): Promise<ApiAnswer<'/api/v1/accounts'>> {
	const accounts = await prisma.account.findMany({
		where: { userId },
		select: {
			id: true,
			name: true,
			nameKey: true,
			source: true,
			institution: true,
			currency: true,
			archivedAt: true
		},
		orderBy: [{ createdAt: 'asc' }, { id: 'asc' }]
	});
	return {
		data: accounts.map((account) => ({
			id: account.id,
			name: displayAccountName(account),
			currency: account.currency,
			archived: account.archivedAt !== null
		}))
	};
}

export async function readCategories({
	userId
}: ApiCaller): Promise<ApiAnswer<'/api/v1/categories'>> {
	const [categories, mappings] = await Promise.all([
		prisma.category.findMany({
			// The stored name of « not categorized », which a transaction answers as null.
			where: { userId, name: { not: UNCLASSIFIED_CATEGORY } },
			select: { id: true, name: true },
			orderBy: [{ name: 'asc' }, { id: 'asc' }]
		}),
		readCategoryNatureMappings(userId)
	]);
	// Folded as a transaction's own nature is, so the two agree.
	const natures = buildCategoryNatureMap(mappings);
	return {
		data: categories.map(({ id, name }) => ({
			id,
			name,
			nature: natures.get(normalizeForMatch(name)) ?? null
		}))
	};
}

export async function readTags(
	{ userId }: ApiCaller,
	{ limit, cursor }: ApiQuery<'/api/v1/tags'>
): Promise<ApiAnswer<'/api/v1/tags'>> {
	const rows = await prisma.tag.findMany({
		where: { userId, ...createdBefore(cursor) },
		select: { id: true, name: true, colorToken: true, createdAt: true },
		orderBy: NEWEST_FIRST,
		take: limit + 1
	});
	const { page, nextCursor } = pageOf(rows, limit, atCreation);
	return {
		data: page.map(({ id, name, colorToken }) => ({
			id,
			name,
			color: isTagColorToken(colorToken) ? colorToken : 'clay'
		})),
		nextCursor
	};
}

export async function readTransactions(
	{ userId }: ApiCaller,
	{ from, to, accountId, limit, cursor }: ApiQuery<'/api/v1/transactions'>
): Promise<ApiAnswer<'/api/v1/transactions'>> {
	const after = cursor === undefined ? null : parseCursor(cursor);
	const account = accountId === undefined ? undefined : await ownAccount(userId, accountId);

	const [rows, mappings] = await Promise.all([
		prisma.transaction.findMany({
			where: {
				userId,
				accountId: account,
				AND: [
					from === undefined ? {} : { date: { gte: new Date(`${from}T00:00:00.000Z`) } },
					to === undefined ? {} : { date: { lt: exclusiveEndOf(new Date(`${to}T00:00:00.000Z`)) } },
					// Compared and sorted by the engine alone, so its own order of ids is the one that counts.
					after === null
						? {}
						: { OR: [{ date: { lt: after.date } }, { date: after.date, id: { lt: after.id } }] }
				]
			},
			select: {
				id: true,
				accountId: true,
				date: true,
				label: true,
				amountCents: true,
				currency: true,
				exponent: true,
				type: true,
				source: true,
				natureManual: true,
				transferPairId: true,
				tags: { select: { tag: { select: { name: true } } }, orderBy: { tag: { name: 'asc' } } },
				...EFFECTIVE_CATEGORY_SELECT
			},
			orderBy: [{ date: 'desc' }, { id: 'desc' }],
			take: limit + 1
		}),
		readCategoryNatureMappings(userId)
	]);

	const natures = buildCategoryNatureMap(mappings);
	const { page, nextCursor } = pageOf(rows, limit, (row) => row);
	return {
		data: page.map((row) => {
			const mapped = mapTransactionWithNature(row, natures);
			const { id, date, label, amountCents, category, nature } = mapped;
			const type = getTransactionKind(mapped);
			// An imported expense is stored as a positive number: only its type says money went out.
			const signed = (cents: number) => decimal(applyKindSign(cents, type), row);
			return {
				id,
				accountId: row.accountId,
				date,
				label,
				amount: signed(amountCents),
				currency: row.currency,
				type,
				category: named(category),
				tags: row.tags.map(({ tag }) => tag.name),
				nature,
				transfer: row.transferPairId !== null,
				transferPairId: row.transferPairId,
				splits:
					row.splits.length === 0
						? []
						: mapTransactionAllocations(row, natures).map((part) => ({
								category: part.category,
								amount: signed(part.amountCents),
								nature: part.nature
							}))
			};
		}),
		nextCursor
	};
}

const named = (category: string) => (category === UNCLASSIFIED_CATEGORY ? null : category);

/** The account named is a claim: another member's answers exactly like one that does not exist. */
async function ownAccount(userId: string, accountId: string): Promise<string> {
	const id = normalizeId(accountId);
	const own =
		id && (await prisma.account.findFirst({ where: { id, userId }, select: { id: true } }));
	if (own) return own.id;
	logReferenceRefused(userId, 'account');
	throw new ApiRefusal(404, 'No such account.');
}

interface Position {
	date: Date;
	id: string;
}

/** `rows` holds one more than the page when there is another one after it. */
function pageOf<Row>(rows: readonly Row[], limit: number, positionOf: (row: Row) => Position) {
	const page = rows.slice(0, limit);
	const more = rows.length > limit;
	return { page, nextCursor: more ? formatCursor(positionOf(page[limit - 1])) : null };
}

const NEWEST_FIRST: { createdAt?: 'desc'; id?: 'desc' }[] = [{ createdAt: 'desc' }, { id: 'desc' }];
const atCreation = ({ createdAt, id }: { createdAt: Date; id: string }) => ({
	date: createdAt,
	id
});
function createdBefore(cursor: string | undefined) {
	if (cursor === undefined) return {};
	const { date, id } = parseCursor(cursor);
	return { OR: [{ createdAt: { lt: date } }, { createdAt: date, id: { lt: id } }] };
}

/** The same for a list worked out in memory. */
function pageInMemory<Row>(
	rows: readonly Row[],
	{ limit, cursor }: { limit: number; cursor?: string },
	positionOf: (row: Row) => Position
) {
	const after = cursor === undefined ? null : parseCursor(cursor);
	const placed = rows
		.map((row) => ({ row, at: positionOf(row) }))
		.sort((a, b) => comparePositions(b.at, a.at))
		.filter(({ at }) => after === null || comparePositions(at, after) < 0);
	const { page, nextCursor } = pageOf(placed.slice(0, limit + 1), limit, ({ at }) => at);
	return { page: page.map(({ row }) => row), nextCursor };
}

function comparePositions(a: Position, b: Position): number {
	const byDate = a.date.getTime() - b.date.getTime();
	return byDate !== 0 ? byDate : Number(a.id > b.id) - Number(a.id < b.id);
}

/** The last row returned. It scopes nothing: the member is in the query beside it. */
const formatCursor = ({ date, id }: Position) =>
	Buffer.from(`${date.toISOString()}|${id}`).toString('base64url');

function parseCursor(cursor: string): Position {
	const [instant, rawId, ...rest] = Buffer.from(cursor, 'base64url').toString().split('|');
	const date = new Date(instant);
	const id = normalizeId(rawId ?? null);
	// The year first: it is NaN for an invalid date, on which `toISOString` throws. From year 1, not
	// 1000: a row stored before that bound existed (#758) can end a page, and its cursor has to work.
	const year = date.getUTCFullYear();
	if (
		rest.length > 0 ||
		!id ||
		!(year >= 1 && year <= STORABLE_YEARS.last) ||
		date.toISOString() !== instant
	) {
		throw new ApiRefusal(400, 'cursor: not one this API returned.');
	}
	return { date, id };
}

export async function readBudgets({ userId }: ApiCaller): Promise<ApiAnswer<'/api/v1/budgets'>> {
	const { month, currency, budgets, otherBudgets, coverage } = await readBudgetMonth(userId);
	return {
		data: {
			month,
			currency: currency.currency,
			budgets: budgets.map((budget) => ({
				id: budget.id,
				category: budget.categoryName,
				limit: decimal(budget.amountCents, currency),
				carried: decimal(budget.carriedCents, currency),
				available: decimal(budget.availableCents, currency),
				spent: decimal(budget.spentCents, currency)
			})),
			otherCurrencyBudgets: otherBudgets.map((budget) => ({
				id: budget.id,
				category: budget.categoryName,
				limit: decimal(budget.amountCents, budget),
				currency: budget.currency
			})),
			conversion: published(coverage)
		}
	};
}

export async function readNetWorth({ userId }: ApiCaller): Promise<ApiAnswer<'/api/v1/net-worth'>> {
	const [accounts, base] = await Promise.all([
		readNetWorthAccounts(userId),
		totalsCurrency(userId)
	]);
	const inBase = await convertBalances(userId, accounts, base, new Date());
	return {
		data: {
			total: decimal(computeNetWorthTotal(inBase.rows, base), base),
			currency: base.currency,
			accounts: accounts.map((account) => ({
				id: account.id,
				name: account.name,
				type: account.type,
				balance: decimal(account.balanceCents, account),
				currency: account.currency
			})),
			conversion: published(inBase.coverage)
		}
	};
}

/** The points are worked out from every balance, whatever the page: only the answer is cut. */
export async function readNetWorthHistory(
	{ userId }: ApiCaller,
	{ from, to, ...paging }: ApiQuery<'/api/v1/net-worth/history'>
): Promise<ApiAnswer<'/api/v1/net-worth/history'>> {
	const [{ points, missed }, base] = await Promise.all([
		readNetWorthSeries(userId),
		totalsCurrency(userId)
	]);
	const between = points.filter(({ capturedAt }) => {
		const day = capturedAt.slice(0, 10);
		return (from === undefined || day >= from) && (to === undefined || day <= to);
	});
	const { page, nextCursor } = pageInMemory(between, paging, ({ capturedAt }) => ({
		date: new Date(capturedAt),
		// One point an instant, so the instant alone places it.
		id: 'net-worth'
	}));
	const { count, currencies } = leftOutOf([...missed.values()]);
	return {
		data: page.map(({ capturedAt, totalCents }) => ({
			at: capturedAt,
			total: decimal(totalCents, base)
		})),
		nextCursor,
		currency: base.currency,
		leftOut: { count, currencies: [...currencies] }
	};
}

export async function readGoals(
	{ userId }: ApiCaller,
	paging: ApiQuery<'/api/v1/goals'>
): Promise<ApiAnswer<'/api/v1/goals'>> {
	const goals = (await viewSavingsGoals(userId)).map(({ record }) => record);
	const { page, nextCursor } = pageInMemory(goals, paging, ({ createdAt, id }) => ({
		date: new Date(createdAt),
		id
	}));
	return {
		data: page.map((goal) => ({
			id: goal.id,
			name: goal.name,
			target: decimal(goal.targetAmountCents, goal),
			current: decimal(goal.currentAmountCents, goal),
			currency: goal.currency,
			progress: goal.progressPercent,
			status: goal.status,
			targetDate: goal.targetDate?.slice(0, 10) ?? null,
			netWorthAccountId: goal.linkedAccount?.id ?? null,
			frozen: goal.linkStale
		})),
		nextCursor
	};
}

export async function readRules(
	{ userId }: ApiCaller,
	{ limit, cursor }: ApiQuery<'/api/v1/rules'>
): Promise<ApiAnswer<'/api/v1/rules'>> {
	const [rows, categoryNameKeys] = await Promise.all([
		prisma.categoryRule.findMany({
			where: { userId, ...createdBefore(cursor) },
			select: {
				id: true,
				name: true,
				matchText: true,
				targetCategory: true,
				targetNature: true,
				isRegex: true,
				enabled: true,
				accountId: true,
				direction: true,
				amountMinMinor: true,
				amountMaxMinor: true,
				amountCurrency: true,
				amountExponent: true,
				tags: { select: { tag: { select: { name: true } } }, orderBy: { tag: { name: 'asc' } } },
				createdAt: true
			},
			orderBy: NEWEST_FIRST,
			take: limit + 1
		}),
		readCategoryNameKeys(prisma, userId)
	]);
	const { page, nextCursor } = pageOf(rows, limit, atCreation);
	return {
		data: page.map((rule) => {
			const { direction, amountCurrency, amountExponent } = rule;
			const unit =
				amountCurrency === null || amountExponent === null
					? null
					: { currency: amountCurrency, exponent: amountExponent };
			const bound = (cents: number | null) =>
				cents === null || unit === null ? null : decimal(cents, unit);
			return {
				id: rule.id,
				name: rule.name,
				match: rule.matchText,
				regex: rule.isRegex,
				type:
					direction !== null && isRuleDirection(direction)
						? direction === 'debit'
							? 'expense'
							: 'income'
						: null,
				accountId: rule.accountId,
				minAmount: bound(rule.amountMinMinor),
				maxAmount: bound(rule.amountMaxMinor),
				currency: amountCurrency,
				category: rule.targetCategory,
				nature: rule.targetNature,
				tags: rule.tags.map(({ tag }) => tag.name),
				enabled: rule.enabled,
				// The two reasons the matcher skips an enabled rule for, as the Rules page says them.
				paused:
					!isRuleTargetLive(rule.targetCategory, categoryNameKeys) ||
					!isStoredRuleDirection(direction)
			};
		}),
		nextCursor
	};
}

type Listed = { readonly count: number; readonly currencies: readonly string[] };
const published = ({ converted, leftOut }: { converted: Listed; leftOut: Listed }) => ({
	converted: { count: converted.count, currencies: [...converted.currencies] },
	leftOut: { count: leftOut.count, currencies: [...leftOut.currencies] }
});
