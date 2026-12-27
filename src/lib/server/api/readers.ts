import { computeNetWorthTotal } from '$lib/domain/netWorth';
import { money, toDecimalString, type Denomination } from '$lib/domain/money';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { applyKindSign, getTransactionKind, STORABLE_YEARS } from '$lib/domain/transaction';
import { displayAccountName } from '$lib/server/accounts/projection';
import type { ApiCaller } from '$lib/server/auth/accessTokens';
import { readBudgetMonth } from '$lib/server/budget/month';
import { exclusiveEndOf } from '$lib/server/date-range';
import { prisma } from '$lib/server/db';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { convertBalances } from '$lib/server/money/conversion';
import { totalsCurrency } from '$lib/server/money/totalsCurrency';
import { readNetWorthAccounts } from '$lib/server/net-worth/service';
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
	const data = await prisma.category.findMany({
		// The stored name of « not categorized », which a transaction answers as null.
		where: { userId, name: { not: UNCLASSIFIED_CATEGORY } },
		select: { id: true, name: true },
		orderBy: [{ name: 'asc' }, { id: 'asc' }]
	});
	return { data };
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
	const page = rows.slice(0, limit);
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
		nextCursor: rows.length > limit ? formatCursor(page[page.length - 1]) : null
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

/** The last row returned. It scopes nothing: the member is in the query beside it. */
const formatCursor = ({ date, id }: { date: Date; id: string }) =>
	Buffer.from(`${date.toISOString()}|${id}`).toString('base64url');

function parseCursor(cursor: string): { date: Date; id: string } {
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

type Listed = { readonly count: number; readonly currencies: readonly string[] };
const published = ({ converted, leftOut }: { converted: Listed; leftOut: Listed }) => ({
	converted: { count: converted.count, currencies: [...converted.currencies] },
	leftOut: { count: leftOut.count, currencies: [...leftOut.currencies] }
});
