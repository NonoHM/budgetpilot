import { buildCashFlowSankey } from '$lib/domain/cashFlowSankey';
import { buildIncomeExpenseByMonth, reportMonths } from '$lib/domain/incomeExpenseByMonth';
import { leftOutOf } from '$lib/domain/leftOut';
import { computeNetWorthTotal } from '$lib/domain/netWorth';
import { money, toDecimalString, type Denomination } from '$lib/domain/money';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { isRuleDirection, isStoredRuleDirection } from '$lib/domain/ruleConditions';
import { isFlowDirection, isScheduleCadence } from '$lib/domain/forecast';
import { isTagColorToken } from '$lib/domain/tags';
import { applyKindSign, getTransactionKind, STORABLE_YEARS } from '$lib/domain/transaction';
import { readInbox } from '$lib/server/alerts/inbox';
import { readAlertSettings } from '$lib/server/alerts/settings';
import { consentState } from '$lib/domain/alerts';
import { RECEIPT_FORMATS } from '$lib/domain/receipts/file';
import { IMPORTED_COUNT_SELECT, importedCountOf } from '$lib/server/import/importedCount';
import { readLastStatement } from '$lib/server/accounts/reconciliation';
import { receiptDownload } from '$lib/server/receipts/download';
import { readReceipt } from '$lib/server/receipts/service';
import { presentReceiptFiles } from '$lib/server/receipts/storage';
import { isStatementAccount } from '$lib/domain/account';
import { displayAccountName } from '$lib/server/accounts/projection';
import type { ApiCaller } from '$lib/server/auth/accessTokens';
import { readBudgetMonth } from '$lib/server/budget/month';
import { isRuleTargetLive, readCategoryNameKeys } from '$lib/server/categories/references';
import { normalizeForMatch } from '$lib/domain/normalize';
import { exclusiveEndOf, parseDateRange } from '$lib/server/date-range';
import { FORECAST_REPORTS_HORIZON_DAYS, loadCashFlowForecast } from '$lib/server/forecast';
import { buildPeriodReport } from '$lib/server/reports/monthly';
import {
	countViewCoverage,
	readTransactionsForRange,
	reportMonthsRange
} from '$lib/server/reports/read';
import { prisma } from '$lib/server/db';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { convertBalances } from '$lib/server/money/conversion';
import { totalsCurrency } from '$lib/server/money/totalsCurrency';
import { readNetWorthAccounts, readNetWorthSeries } from '$lib/server/net-worth/service';
import { viewSavingsGoals } from '$lib/server/savings-goals/service';
import {
	anonymizeDetailText,
	maskFileName,
	maskGroupedNumbers
} from '$lib/server/transactions/anonymize';
import {
	getCurrentBillsMonth,
	getOldestNavigableBillsMonth,
	readBillsMonth
} from '$lib/server/upcoming-bills/service';
import {
	buildCategoryNatureMap,
	EFFECTIVE_CATEGORY_SELECT,
	mapTransactionAllocations,
	mapTransactionWithNature,
	readCategoryNatureMappings
} from '$lib/server/transactions/nature';
import { normalizeId } from '$lib/server/transactions/where';
import type { ApiAnswer, ApiQuery } from './contract';
import { paymentIds } from './paymentId';
import { ApiRefusal } from './problem';

/**
 * What each API route reads (#1523). Every query is scoped by `caller.userId`, which the gate took
 * from the token's row. A figure added up from rows (spent, carried, net worth) comes from the
 * function its page calls, so the two cannot disagree.
 */

export const decimal = (cents: number, { currency, exponent }: Denomination) =>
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
	const dated = datedWithin({ from, to, cursor });
	const account = accountId === undefined ? undefined : await ownAccount(userId, accountId);

	const [rows, mappings] = await Promise.all([
		prisma.transaction.findMany({
			where: {
				userId,
				accountId: account,
				AND: dated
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

/** The transactions of a page, by day then id. */
function datedWithin({ from, to, cursor }: { from?: string; to?: string; cursor?: string }) {
	const after = cursor === undefined ? null : parseCursor(cursor);
	return [
		from === undefined ? {} : { date: { gte: new Date(`${from}T00:00:00.000Z`) } },
		to === undefined ? {} : { date: { lt: exclusiveEndOf(new Date(`${to}T00:00:00.000Z`)) } },
		// Compared and sorted by the engine alone, so its own order of ids is the one that counts.
		after === null
			? {}
			: { OR: [{ date: { lt: after.date } }, { date: after.date, id: { lt: after.id } }] }
	];
}

export async function readNotes(
	{ userId }: ApiCaller,
	{ from, to, limit, cursor }: ApiQuery<'/api/v1/notes'>
): Promise<ApiAnswer<'/api/v1/notes'>> {
	const rows = await prisma.transaction.findMany({
		where: {
			userId,
			OR: [{ notes: { not: null } }, { splits: { some: { note: { not: null } } } }],
			AND: datedWithin({ from, to, cursor })
		},
		select: {
			id: true,
			date: true,
			notes: true,
			source: true,
			// In the order `/api/v1/transactions` gives the parts.
			splits: { select: { note: true }, orderBy: EFFECTIVE_CATEGORY_SELECT.splits.orderBy }
		},
		orderBy: [{ date: 'desc' }, { id: 'desc' }],
		take: limit + 1
	});
	const { page, nextCursor } = pageOf(rows, limit, (row) => row);
	return {
		data: page.map(({ id, date, notes, source, splits }) => ({
			transactionId: id,
			date: date.toISOString().slice(0, 10),
			// The member's own words as they wrote them. The bank's can hold an account number, which the
			// page shortens too.
			note:
				notes === null || source === 'manual'
					? notes
					: anonymizeDetailText(maskGroupedNumbers(notes), Infinity),
			splits: splits.map(({ note }) => note)
		})),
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

export async function readRecurring(
	{ userId }: ApiCaller,
	{ month = getCurrentBillsMonth(), ...paging }: ApiQuery<'/api/v1/recurring'>
): Promise<ApiAnswer<'/api/v1/recurring'>> {
	const oldest = getOldestNavigableBillsMonth();
	// Nothing is worked out before it: an empty answer would say that nothing was paid.
	if (month < oldest) throw new ApiRefusal(400, `month: the first one is ${oldest}.`);
	const [{ bills, coverage }, base] = await Promise.all([
		readBillsMonth(userId, month),
		totalsCurrency(userId)
	]);
	const ids = paymentIds(userId, bills.rows);
	const { page, nextCursor } = pageInMemory(
		bills.rows.map((row, index) => ({ row, index })),
		paging,
		({ row, index }) => ({
			date: new Date(row.dateIso),
			// A payment has no id of its own: its place in the month tells two of one day apart.
			id: `payment-${String(index).padStart(6, '0')}`
		})
	);
	return {
		data: page.map(({ row, index }) => ({
			id: ids[index],
			name: row.label,
			type: row.direction,
			// Empty on a planned payment, which has none.
			category: named(row.category) || null,
			nature: row.nature,
			date: row.dateIso,
			amount: decimal(row.amountCents, base),
			status: row.status,
			daysLate: row.daysLate,
			confidence: row.tier,
			cadence: row.cadence,
			scheduleId: row.scheduledId
		})),
		nextCursor,
		month: bills.month,
		currency: base.currency,
		toPay: decimal(bills.remainingExpenseCents, base),
		toReceive: decimal(bills.expectedIncomeCents, base),
		conversion: published(coverage)
	};
}

export async function readSchedules(
	{ userId }: ApiCaller,
	{ limit, cursor }: ApiQuery<'/api/v1/recurring/schedules'>
): Promise<ApiAnswer<'/api/v1/recurring/schedules'>> {
	const rows = await prisma.scheduledTransaction.findMany({
		where: { userId, ...createdBefore(cursor) },
		orderBy: NEWEST_FIRST,
		take: limit + 1
	});
	const { page, nextCursor } = pageOf(rows, limit, atCreation);
	return {
		// A restored row outside the closed lists is skipped, as the app skips it.
		data: page.flatMap(({ id, label, direction, amountCents, cadence, firstDate, ...unit }) =>
			isFlowDirection(direction) && isScheduleCadence(cadence)
				? {
						id,
						name: label,
						type: direction,
						amount: decimal(amountCents, unit),
						currency: unit.currency,
						cadence,
						firstDate: firstDate.toISOString().slice(0, 10)
					}
				: []
		),
		nextCursor
	};
}

export async function readAlerts({ userId }: ApiCaller): Promise<ApiAnswer<'/api/v1/alerts'>> {
	const { alerts, digest } = await readInbox(userId);
	return {
		data: alerts.flatMap(({ alert, unread }): ApiAnswer<'/api/v1/alerts'>['data'] => {
			const { key: id } = alert;
			const seen = !unread;
			switch (alert.kind) {
				case 'consent':
					return [
						{
							id,
							kind: alert.kind,
							seen,
							bank: alert.bank,
							state: alert.state,
							expiresOn: alert.expiresOn
						}
					];
				case 'balance':
					return [
						{
							id,
							kind: alert.kind,
							seen,
							account: alert.account,
							balance: decimal(alert.balanceCents, alert),
							currency: alert.currency
						}
					];
				case 'budget':
					return [
						{
							id,
							kind: alert.kind,
							seen,
							category: alert.category,
							status: alert.status,
							spent: decimal(alert.spentCents, alert),
							limit: decimal(alert.limitCents, alert),
							currency: alert.currency
						}
					];
				case 'charge':
					return [
						{
							id,
							kind: alert.kind,
							seen,
							transactionId: alert.transactionId,
							label: alert.label,
							date: alert.date,
							amount: decimal(alert.amountCents, alert),
							currency: alert.currency
						}
					];
				case 'digest':
					return digest === null
						? []
						: [
								{
									id,
									kind: alert.kind,
									seen,
									from: alert.from,
									to: alert.to,
									income: decimal(digest.incomeCents, digest),
									expense: decimal(digest.expenseCents, digest),
									currency: digest.currency,
									leftOut: {
										count: digest.leftOut.count,
										currencies: [...digest.leftOut.currencies]
									}
								}
							];
			}
		})
	};
}

export async function readAlertChoices({
	userId
}: ApiCaller): Promise<ApiAnswer<'/api/v1/alerts/settings'>> {
	const { largeChargeCents, lowBalanceCents, denomination, ...on } =
		await readAlertSettings(userId);
	const threshold = (cents: number | null) =>
		cents === null ? null : decimal(cents, denomination);
	return {
		data: {
			consentExpiry: on.consentExpiry,
			weeklyDigest: on.weeklyDigest,
			budgetLimit: on.budgetLimit,
			largeCharge: threshold(largeChargeCents),
			lowBalance: threshold(lowBalanceCents),
			currency: denomination.currency
		}
	};
}

type Listed = { readonly count: number; readonly currencies: readonly string[] };
export async function readExchangeRates(
	{ userId }: ApiCaller,
	{ limit, cursor }: ApiQuery<'/api/v1/exchange-rates'>
): Promise<ApiAnswer<'/api/v1/exchange-rates'>> {
	const rows = await prisma.memberRate.findMany({
		where: { userId, ...createdBefore(cursor) },
		select: { id: true, currency: true, date: true, rate: true, createdAt: true },
		orderBy: NEWEST_FIRST,
		take: limit + 1
	});
	const { page, nextCursor } = pageOf(rows, limit, atCreation);
	return {
		data: page.map(({ id, currency, date, rate }) => ({
			id,
			currency,
			from: date.toISOString().slice(0, 10),
			rate
		})),
		nextCursor
	};
}

export async function readReport(
	{ userId }: ApiCaller,
	{ from, to }: ApiQuery<'/api/v1/reports'>
): Promise<ApiAnswer<'/api/v1/reports'>> {
	if ((from === undefined) !== (to === undefined)) {
		throw new ApiRefusal(400, 'from, to: give both, or neither.');
	}
	const period = reportPeriod(from, to);
	const base = await totalsCurrency(userId);
	const [{ transactions, allocations }, coverage] = await Promise.all([
		readTransactionsForRange(userId, period.from, period.to),
		countViewCoverage(userId, base, 'period', { period: [period], monthly: [] })
	]);
	const report = buildPeriodReport(transactions, allocations, period.fromDate);
	const { income, expenses } = buildCashFlowSankey(allocations, Infinity);
	const shares = (side: typeof income) =>
		side.map(({ category, cents }) => ({
			category: named(category ?? UNCLASSIFIED_CATEGORY),
			amount: decimal(cents, base)
		}));
	return {
		data: {
			from: period.fromDate,
			to: period.toDate,
			currency: base.currency,
			income: decimal(report.incomeCents, base),
			expense: decimal(report.expenseCents, base),
			balance: decimal(report.balanceCents, base),
			incomeByCategory: shares(income),
			expenseByCategory: shares(expenses),
			transactions: report.transactionCount,
			transfersLeftOut: report.transfersLeftOutCount,
			conversion: published(coverage)
		}
	};
}

function reportPeriod(from: string | undefined, to: string | undefined) {
	if (from === undefined || to === undefined) {
		return parseDateRange(new URLSearchParams({ period: 'this-month' }));
	}
	if (from > to) throw new ApiRefusal(400, 'from: after `to`.');
	return {
		from: new Date(`${from}T00:00:00.000Z`),
		to: exclusiveEndOf(new Date(`${to}T00:00:00.000Z`)),
		fromDate: from,
		toDate: to
	};
}

export async function readMonthlyReport({
	userId
}: ApiCaller): Promise<ApiAnswer<'/api/v1/reports/monthly'>> {
	const months = reportMonths(new Date().toISOString().slice(0, 10));
	const range = reportMonthsRange(months);
	const base = await totalsCurrency(userId);
	const [{ allocations }, coverage] = await Promise.all([
		readTransactionsForRange(userId, range.from, range.to),
		countViewCoverage(userId, base, 'monthly', { period: [], monthly: [range] })
	]);
	return {
		data: {
			currency: base.currency,
			months: buildIncomeExpenseByMonth(allocations, months).map((each) => ({
				month: each.month,
				income: decimal(each.incomeCents, base),
				expense: decimal(each.expenseCents, base),
				partial: each.partial
			})),
			conversion: published(coverage)
		}
	};
}

export async function readForecast({
	userId
}: ApiCaller): Promise<ApiAnswer<'/api/v1/reports/forecast'>> {
	const base = await totalsCurrency(userId);
	const [{ ledger, hasBalanceAnchor }, coverage] = await Promise.all([
		loadCashFlowForecast(userId, FORECAST_REPORTS_HORIZON_DAYS),
		countViewCoverage(userId, base, 'forecast', { period: [], monthly: [] })
	]);
	return {
		data: {
			currency: base.currency,
			fromBalance: hasBalanceAnchor,
			days: ledger.days.map(({ date, balanceCents }, index) => ({
				date,
				balance: decimal(balanceCents, base),
				projected: index > ledger.todayIndex
			})),
			conversion: published(coverage)
		}
	};
}

const published = ({ converted, leftOut }: { converted: Listed; leftOut: Listed }) => ({
	converted: { count: converted.count, currencies: [...converted.currencies] },
	leftOut: { count: leftOut.count, currencies: [...leftOut.currencies] }
});

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

export async function readImports(
	{ userId }: ApiCaller,
	{ limit, cursor }: ApiQuery<'/api/v1/imports'>
): Promise<ApiAnswer<'/api/v1/imports'>> {
	const rows = await prisma.importBatch.findMany({
		where: { userId, ...createdBefore(cursor) },
		select: {
			id: true,
			createdAt: true,
			source: true,
			fileName: true,
			accountId: true,
			periodStart: true,
			periodEnd: true,
			rowCount: true,
			duplicateRows: true,
			invalidRows: true,
			...IMPORTED_COUNT_SELECT
		},
		orderBy: NEWEST_FIRST,
		take: limit + 1
	});
	const { page, nextCursor } = pageOf(rows, limit, atCreation);
	return {
		data: page.map((batch) => {
			const fromBank = batch.source === 'enablebanking';
			return {
				id: batch.id,
				importedAt: batch.createdAt.toISOString(),
				origin: fromBank ? ('bank' as const) : ('file' as const),
				name: batch.fileName === null || fromBank ? batch.fileName : maskFileName(batch.fileName),
				accountId: batch.accountId,
				from: batch.periodStart && isoDay(batch.periodStart),
				to: batch.periodEnd && isoDay(batch.periodEnd),
				rows: batch.rowCount,
				transactions: importedCountOf(batch),
				duplicates: batch.duplicateRows,
				invalid: batch.invalidRows
			};
		}),
		nextCursor
	};
}

/** Its state, and never the consent itself nor what the bank answered to a failed sync. */
export async function readBankConnections(
	{ userId }: ApiCaller,
	{ limit, cursor }: ApiQuery<'/api/v1/bank-connections'>
): Promise<ApiAnswer<'/api/v1/bank-connections'>> {
	const rows = await prisma.bankConnection.findMany({
		where: { userId, ...createdBefore(cursor) },
		select: {
			id: true,
			createdAt: true,
			aspspName: true,
			status: true,
			consentExpiresAt: true,
			lastSyncAt: true,
			lastSyncStatus: true,
			accounts: { where: { userId }, select: { id: true }, orderBy: { id: 'asc' } }
		},
		orderBy: NEWEST_FIRST,
		take: limit + 1
	});
	const now = new Date();
	const { page, nextCursor } = pageOf(rows, limit, atCreation);
	return {
		data: page.map((connection) => ({
			id: connection.id,
			bank: connection.aspspName,
			state: consentState(connection, now) ?? 'active',
			expiresOn: connection.consentExpiresAt && isoDay(connection.consentExpiresAt),
			lastSyncAt: connection.lastSyncAt?.toISOString() ?? null,
			lastSyncOk: connection.lastSyncStatus === null ? null : connection.lastSyncStatus === 'ok',
			accountIds: connection.accounts.map(({ id }) => id)
		})),
		nextCursor
	};
}

export async function readStatementBalances(
	{ userId }: ApiCaller,
	{ limit, cursor }: ApiQuery<'/api/v1/statement-balances'>
): Promise<ApiAnswer<'/api/v1/statement-balances'>> {
	const rows = await prisma.account.findMany({
		where: { userId, statementDate: { not: null }, ...createdBefore(cursor) },
		select: {
			id: true,
			createdAt: true,
			source: true,
			currency: true,
			exponent: true,
			openingDate: true,
			openingBalanceCents: true,
			statementDate: true,
			statementBalanceCents: true
		},
		orderBy: NEWEST_FIRST,
		take: limit + 1
	});
	const { page, nextCursor } = pageOf(rows, limit, atCreation);
	const data: ApiAnswer<'/api/v1/statement-balances'>['data'] = [];
	// One account at a time: each adds up its transactions, and a page of them at once would take
	// every connection to the database.
	for (const account of page.filter(isStatementAccount)) {
		const last = await readLastStatement(userId, account);
		if (!last) continue;
		data.push({
			accountId: account.id,
			date: last.date,
			balance: decimal(last.balanceCents, account),
			difference: last.differenceCents === null ? null : decimal(last.differenceCents, account),
			currency: account.currency
		});
	}
	return { data, nextCursor };
}

export async function readReceipts(
	{ userId }: ApiCaller,
	{ limit, cursor }: ApiQuery<'/api/v1/receipts'>
): Promise<ApiAnswer<'/api/v1/receipts'>> {
	const rows = await prisma.receipt.findMany({
		where: { transaction: { userId }, ...createdBefore(cursor) },
		select: {
			id: true,
			transactionId: true,
			fileId: true,
			fileName: true,
			format: true,
			sizeBytes: true,
			createdAt: true
		},
		orderBy: NEWEST_FIRST,
		take: limit + 1
	});
	const present = rows.length === 0 ? new Set<string>() : await presentReceiptFiles(userId);
	const { page, nextCursor } = pageOf(rows, limit, atCreation);
	return {
		data: page.map((receipt) => ({
			id: receipt.id,
			transactionId: receipt.transactionId,
			fileName: receipt.fileName,
			mediaType: RECEIPT_FORMATS[receipt.format].mediaType,
			size: receipt.sizeBytes,
			addedAt: receipt.createdAt.toISOString(),
			available: receipt.fileId !== null && present.has(receipt.fileId)
		})),
		nextCursor
	};
}

export async function readReceiptDownload({ userId }: ApiCaller, named: string): Promise<Response> {
	const id = normalizeId(named);
	const receipt = id ? await readReceipt(userId, id) : null;
	if (!receipt) {
		logReferenceRefused(userId, 'receipt');
		throw new ApiRefusal(404, 'No such receipt.');
	}
	if (!receipt.file) {
		// authz-exempt: the member's own receipt, whose file a restore has not brought back yet
		throw new ApiRefusal(404, 'The file of this receipt is not on the server.');
	}
	return receiptDownload(receipt, receipt.file);
}
