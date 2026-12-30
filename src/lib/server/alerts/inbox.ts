import {
	CHARGE_WINDOW_DAYS,
	CONSENT_SOON_DAYS,
	consentState,
	digestWeek,
	suggestLargeCharge,
	suggestLowBalance,
	SUGGESTION_MONTHS,
	type Alert,
	type BalanceAlert,
	type BudgetLimitAlert,
	type ChargeAlert,
	type ConsentAlert,
	type DeletionsAlert,
	type DigestAlert
} from '$lib/domain/alerts';
import { env } from '$env/dynamic/private';
import { summarizeBudgetAllocations } from '$lib/domain/budget';
import type { LeftOut } from '$lib/domain/leftOut';
import { MAX_MANUAL_AMOUNT_MAJOR, maxMinorUnits, type Denomination } from '$lib/domain/money';
import { MAX_NET_WORTH_BALANCE_MAJOR } from '$lib/domain/netWorth';
import type { TransactionNature, TransactionSource } from '$lib/domain/transaction';
import { waitingByToken } from '$lib/server/api/deletions';
import { isBankSyncEnabled } from '$lib/server/banking/config';
import { readDashboardData, readDashboardDataForRange } from '$lib/server/budget/dashboard';
import { rankAlertedBudgets } from '$lib/server/dashboard/insights';
import { withConcurrentWriteRetry } from '$lib/server/database/upsert';
import { prisma } from '$lib/server/db';
import { errorFields, log, requestErrorId } from '$lib/server/logging';
import { ATTRIBUTE as A, EVENT as E } from '$lib/server/logging/names';
import { convertBalances, convertRows, utcDay } from '$lib/server/money/conversion';
import { inTotalsCurrency, totalsCurrency } from '$lib/server/money/totalsCurrency';
import { collectAllTransactions } from '$lib/server/transactions/batch';
import {
	buildCategoryNatureMap,
	EFFECTIVE_CATEGORY_SELECT,
	mapTransactionAllocations
} from '$lib/server/transactions/nature';
import { readAlertSettings, type AlertSettings } from './settings';

/**
 * The member's alerts (#1458), worked out from their rows on every read: the inbox and the bell's
 * count come from the one list below, so they are never two different lists. The only stored part
 * is which ones the member has seen (`AlertRead`), written here and cleared by a restore. Every read names `userId`.
 */

const DAY_MS = 86_400_000;
const MAX_CHARGES = 20;
/** How long a seen mark outlives its alert, so one that comes and goes is not new each time. */
export const READ_KEPT_DAYS = 365;

const NOT_A_CHARGE = new Set<TransactionNature>(['transfer', 'investment']);

const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const dayStart = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

/** The most pressing first: what is about to be deleted, a dead connection, then money about to run out, then the news. */
export async function currentAlerts(
	userId: string,
	settings: AlertSettings,
	now: Date
): Promise<Alert[]> {
	const { largeChargeCents, lowBalanceCents, denomination } = settings;
	const groups = await Promise.all([
		deletionsAlerts(userId),
		settings.consentExpiry ? consentAlerts(userId, now) : [],
		lowBalanceCents === null ? [] : balanceAlerts(userId, lowBalanceCents, denomination, now),
		settings.budgetLimit ? budgetAlerts(userId, now) : [],
		largeChargeCents === null ? [] : chargeAlerts(userId, largeChargeCents, denomination, now),
		settings.weeklyDigest ? digestAlerts(userId, now) : []
	]);
	return groups.flat();
}

/**
 * The alerts the dashboard's to-do list shows too (#1880). A bank access is listed whatever the
 * member chose to be alerted of: until it is renewed no new transaction arrives. A low balance needs
 * the amount chosen in the alert settings, since nothing else says what low is.
 */
export async function readTodoAlerts(
	userId: string,
	now: Date
): Promise<(ConsentAlert | BalanceAlert)[]> {
	const { lowBalanceCents, denomination } = await readAlertSettings(userId);
	const groups = await Promise.all([
		consentAlerts(userId, now),
		lowBalanceCents === null ? [] : balanceAlerts(userId, lowBalanceCents, denomination, now)
	]);
	return groups.flat();
}

/**
 * One for each token that asked to delete something. The key holds the newest request, so one more
 * shows as new. What is already gone counts until the list on its page, or the next pass, drops it.
 */
async function deletionsAlerts(userId: string): Promise<DeletionsAlert[]> {
	return (await waitingByToken(userId)).map(({ tokenId, tokenName, count, from, newest }) => ({
		kind: 'deletions',
		key: `deletions:${tokenId}:${newest.toISOString()}`,
		token: tokenName,
		count,
		from: isoDay(from)
	}));
}

async function consentAlerts(userId: string, now: Date): Promise<ConsentAlert[]> {
	// With bank sync off the renewal the alert asks for cannot be done here.
	if (!isBankSyncEnabled(env)) return [];
	const connections = await prisma.bankConnection.findMany({
		where: {
			userId,
			OR: [
				{ status: { not: 'active' } },
				{ consentExpiresAt: { lte: new Date(now.getTime() + CONSENT_SOON_DAYS * DAY_MS) } }
			]
		},
		select: {
			id: true,
			status: true,
			aspspName: true,
			consentExpiresAt: true,
			lastCompleteSyncAt: true
		},
		orderBy: [{ consentExpiresAt: 'asc' }, { id: 'asc' }]
	});
	return connections.flatMap((connection) => {
		const state = consentState(connection, now);
		if (!state) return [];
		const expiresOn = connection.consentExpiresAt && isoDay(connection.consentExpiresAt);
		return {
			kind: 'consent' as const,
			// Two ends of one connection are two alerts: a renewal moves the date, and where the bank
			// refused before it, a sync that worked in between tells them apart. Only there: a sync
			// that works each day before the end would make one alert a new one every day.
			key: `consent:${connection.id}:${expiresOn}:${state}${state === 'ended' ? `:${connection.lastCompleteSyncAt && isoDay(connection.lastCompleteSyncAt)}` : ''}`,
			state,
			bank: connection.aspspName,
			expiresOn: state === 'soon' ? expiresOn : null
		};
	});
}

/**
 * Checking accounts under the threshold: a savings account at zero is a choice, not a surprise. The
 * threshold is taken into the account's own currency, so the balances it is compared with are read
 * as stored. One alert a month while it lasts: a key naming the start of the dip would move with
 * the day's rate and with a back-dated balance, and show as new each time (contradiction pass).
 */
async function balanceAlerts(
	userId: string,
	thresholdCents: number,
	denomination: Denomination,
	now: Date
): Promise<BalanceAlert[]> {
	const accounts = await prisma.netWorthAccount.findMany({
		where: { userId, deletedAt: null, type: 'checking' },
		select: { id: true, name: true, balanceCents: true, currency: true, exponent: true },
		orderBy: [{ createdAt: 'asc' }, { id: 'asc' }]
	});
	// Once per currency, not per account: this runs on every page.
	const limits = new Map<string, number | undefined>();
	for (const { currency, exponent } of accounts) {
		const unit = `${currency}|${exponent}`;
		if (limits.has(unit)) continue;
		const { rows } = await convertRows(
			userId,
			[{ ...denomination, date: utcDay(now), amountCents: thresholdCents }],
			{ currency, exponent }
		);
		limits.set(unit, rows[0]?.amountCents);
	}
	return accounts.flatMap((account) => {
		const limit = limits.get(`${account.currency}|${account.exponent}`);
		if (limit === undefined || account.balanceCents >= limit) return [];
		return {
			kind: 'balance' as const,
			key: `balance:${account.id}:${isoDay(now).slice(0, 7)}`,
			account: account.name,
			balanceCents: account.balanceCents,
			...inTotalsCurrency(account)
		};
	});
}

/** The budgets the dashboard flags, by its own rule and in its own order. */
async function budgetAlerts(userId: string, now: Date): Promise<BudgetLimitAlert[]> {
	const month = isoDay(now).slice(0, 7);
	const [data, budgets, base] = await Promise.all([
		readDashboardData(userId, month, { withCarry: true }),
		prisma.monthlyBudget.findMany({ where: { userId }, select: { id: true, categoryName: true } }),
		totalsCurrency(userId)
	]);
	const idByCategory = new Map(budgets.map((budget) => [budget.categoryName, budget.id]));
	const { categorySummaries } = summarizeBudgetAllocations(data.allocations, data.budgets, month);
	return rankAlertedBudgets(categorySummaries).flatMap((summary) =>
		summary.status === 'ok'
			? []
			: {
					kind: 'budget' as const,
					key: `budget:${idByCategory.get(summary.category)}:${month}:${summary.status}`,
					status: summary.status,
					category: summary.category,
					spentCents: summary.spentCents,
					limitCents: summary.limitCents,
					...base
				}
	);
}

/**
 * Expenses in `[from, to)` of at least `minCents` in `denomination`, newest first. Transfers,
 * investments and statement adjustments are left out. `amountCents` is the size compared; `own` is the row as stored.
 */
async function readCharges(
	userId: string,
	range: { from: Date; to: Date },
	minCents: number,
	denomination: Denomination
) {
	const [read, mappings] = await Promise.all([
		collectAllTransactions(
			{
				userId,
				date: { gte: range.from, lt: range.to },
				transferPairId: null,
				source: { not: 'adjustment' satisfies TransactionSource },
				// An amount is stored signed or as a magnitude; a foreign row is judged once converted.
				OR: [
					{ amountCents: { gte: minCents } },
					{ amountCents: { lte: -minCents } },
					{ NOT: inTotalsCurrency(denomination) }
				]
			},
			{
				id: true,
				date: true,
				label: true,
				amountCents: true,
				currency: true,
				exponent: true,
				type: true,
				source: true,
				natureManual: true,
				transferPairId: true,
				...EFFECTIVE_CATEGORY_SELECT
			}
		),
		prisma.categoryNatureMapping.findMany({
			where: { userId },
			select: { categoryName: true, nature: true }
		})
	]);
	const natures = buildCategoryNatureMap(mappings);
	const own = read.map((row) => ({
		...row,
		own: { amountCents: Math.abs(row.amountCents), ...inTotalsCurrency(row) }
	}));
	const { rows } = await convertRows(userId, own, denomination);
	return rows.flatMap((row) => {
		// By part, so a purchase split with a transfer is judged on what was spent.
		const amountCents = mapTransactionAllocations(row, natures)
			.filter(({ kind, nature }) => kind === 'expense' && !NOT_A_CHARGE.has(nature))
			.reduce((total, part) => total + Math.abs(part.amountCents), 0);
		return amountCents < minCents
			? []
			: { id: row.id, label: row.label, date: isoDay(row.date), amountCents, own: row.own };
	});
}

async function chargeAlerts(
	userId: string,
	thresholdCents: number,
	denomination: Denomination,
	now: Date
): Promise<ChargeAlert[]> {
	const tomorrow = utcDay(now).getTime() + DAY_MS;
	const charges = await readCharges(
		userId,
		{ from: new Date(tomorrow - CHARGE_WINDOW_DAYS * DAY_MS), to: new Date(tomorrow) },
		thresholdCents,
		denomination
	);
	return charges.slice(0, MAX_CHARGES).map((charge) => ({
		kind: 'charge',
		key: `charge:${charge.id}`,
		transactionId: charge.id,
		label: charge.label,
		date: charge.date,
		...charge.own
	}));
}

/** One line for a week that had any transaction. Its figures are read by the inbox alone. */
async function digestAlerts(userId: string, now: Date): Promise<DigestAlert[]> {
	const { from, to } = digestWeek(now);
	const any = await prisma.transaction.findFirst({
		where: { userId, date: digestDates(from, to) },
		select: { id: true }
	});
	return any ? [{ kind: 'digest', key: `digest:${from}`, from, to }] : [];
}

const digestDates = (from: string, to: string) => ({
	gte: dayStart(from),
	lt: new Date(dayStart(to).getTime() + DAY_MS)
});

export interface DigestFigures extends Denomination {
	expenseCents: number;
	incomeCents: number;
	leftOut: LeftOut;
}

/** The week's totals, by the rule of every other income and expense figure. */
async function readDigest(userId: string, { from, to }: DigestAlert): Promise<DigestFigures> {
	const { gte, lt } = digestDates(from, to);
	const [data, base] = await Promise.all([
		readDashboardDataForRange(userId, { from: gte, to: lt, budgetMonth: from.slice(0, 7) }),
		totalsCurrency(userId)
	]);
	const { incomeCents, expenseCents } = summarizeBudgetAllocations(data.allocations, [], from);
	return { incomeCents, expenseCents, leftOut: data.coverage.leftOut, ...base };
}

export async function readKeys(userId: string, alerts: readonly Alert[]): Promise<Set<string>> {
	if (alerts.length === 0) return new Set();
	const rows = await prisma.alertRead.findMany({
		where: { userId, alertKey: { in: alerts.map((alert) => alert.key) } },
		select: { alertKey: true }
	});
	return new Set(rows.map((row) => row.alertKey));
}

export type InboxAlert = { alert: Alert; unread: boolean };

export async function readInbox(
	userId: string,
	now = new Date()
): Promise<{ alerts: InboxAlert[]; digest: DigestFigures | null; allOff: boolean }> {
	const settings = await readAlertSettings(userId);
	const alerts = await currentAlerts(userId, settings, now);
	const week = alerts.find((alert) => alert.kind === 'digest');
	const [read, digest] = await Promise.all([
		readKeys(userId, alerts),
		week ? readDigest(userId, week) : null
	]);
	return {
		alerts: alerts.map((alert) => ({ alert, unread: !read.has(alert.key) })),
		digest,
		allOff:
			!settings.consentExpiry &&
			!settings.weeklyDigest &&
			!settings.budgetLimit &&
			settings.largeChargeCents === null &&
			settings.lowBalanceCents === null
	};
}

/**
 * The bell's number, on every page. It never fails the page it sits on: an error is logged as the
 * request's own and the bell shows no number.
 */
export async function countUnreadAlerts(userId: string, now = new Date()): Promise<number> {
	try {
		const alerts = await currentAlerts(userId, await readAlertSettings(userId), now);
		return alerts.length - (await readKeys(userId, alerts)).size;
	} catch (caught) {
		log({
			event: E.requestFailed,
			attributes: {
				...errorFields(caught),
				[A.httpStatus]: 500,
				[A.errorId]: requestErrorId() ?? crypto.randomUUID()
			}
		});
		return 0;
	}
}

/**
 * Marks as seen the alerts the inbox showed. The posted keys are a claim: only those among the
 * member's own current alerts are stored, so a request can neither store text of its own nor hide
 * an alert that does not exist yet.
 */
export async function markAlertsSeen(
	userId: string,
	posted: readonly string[],
	now = new Date()
): Promise<void> {
	const shown = new Set(posted);
	const alerts = await currentAlerts(userId, await readAlertSettings(userId), now);
	const read = await readKeys(userId, alerts);
	const seen = alerts.filter(({ key }) => shown.has(key) && !read.has(key));
	for (const { key: alertKey } of seen) {
		await withConcurrentWriteRetry(() =>
			prisma.alertRead.upsert({
				where: { userId_alertKey: { userId, alertKey } },
				update: {},
				create: { userId, alertKey, readAt: now }
			})
		);
	}
	await prisma.alertRead.deleteMany({
		where: {
			userId,
			readAt: { lt: new Date(now.getTime() - READ_KEPT_DAYS * DAY_MS) },
			alertKey: { notIn: alerts.map((alert) => alert.key) }
		}
	});
}

/** What each threshold starts at when its alert is switched on, from the last three months. */
export async function suggestThresholds(
	userId: string,
	denomination: Denomination,
	now = new Date()
): Promise<{ largeChargeCents: number | null; lowBalanceCents: number | null }> {
	const monthStart = (offset: number) =>
		new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
	const since = monthStart(-SUGGESTION_MONTHS);
	const [charges, accounts] = await Promise.all([
		readCharges(userId, { from: since, to: monthStart(0) }, 1, denomination),
		prisma.netWorthAccount.findMany({
			where: { userId, deletedAt: null, type: 'checking' },
			select: {
				balanceCents: true,
				currency: true,
				exponent: true,
				snapshots: {
					where: { capturedAt: { gte: since } },
					select: { balanceCents: true, currency: true, exponent: true }
				}
			}
		})
	]);
	const largestByMonth = new Map<string, number>();
	for (const { date, amountCents } of charges) {
		const month = date.slice(0, 7);
		largestByMonth.set(month, Math.max(largestByMonth.get(month) ?? 0, amountCents));
	}
	const balances = await convertBalances(
		userId,
		accounts.flatMap((account) => [
			{ balanceCents: account.balanceCents, ...inTotalsCurrency(account) },
			...account.snapshots.map((row) => ({
				balanceCents: row.balanceCents,
				...inTotalsCurrency(row)
			}))
		]),
		denomination,
		now
	);
	const lowest = balances.rows.reduce<number | null>(
		(low, { balanceCents }) => (low === null ? balanceCents : Math.min(low, balanceCents)),
		null
	);
	// Never more than the form takes, or switching the alert on would be refused.
	const upTo = (cents: number | null, major: number) =>
		cents === null ? null : Math.min(cents, maxMinorUnits(major, denomination));
	return {
		largeChargeCents: upTo(
			suggestLargeCharge([...largestByMonth.values()], denomination.exponent),
			MAX_MANUAL_AMOUNT_MAJOR
		),
		lowBalanceCents: upTo(
			suggestLowBalance(lowest, denomination.exponent),
			MAX_NET_WORTH_BALANCE_MAJOR
		)
	};
}
