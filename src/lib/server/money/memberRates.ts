import type { TransactionClient } from '$lib/server/auth';
import { prisma } from '$lib/server/db';
import { denominationOf } from '$lib/domain/currencies';
import {
	ANCHOR_CURRENCY,
	MAX_MEMBER_RATES,
	parseRate,
	type FoundRate
} from '$lib/domain/exchangeRate';
import { findRate, oldestWaiting } from '$lib/domain/conversion';
import { isStorableIsoDate } from '$lib/domain/transaction';
import { loadRates } from './conversion';

/**
 * The rates a member types (#1452). Every read and write names `userId` in the same where clause;
 * an id posted by the client that does not resolve for this member is refused as not found.
 */

export type MemberRateInput = { currency: string; date: string; rate: string };
export type MemberRateRefusal = 'currency' | 'date' | 'rate' | 'limit';

/**
 * The posted fields, each checked against a closed rule: an ISO 4217 code other than the euro, a
 * storable calendar day no later than `today`, the rate grammar. Pure, so the date gate (#758)
 * reads the same check.
 */
export function readMemberRate(
	input: MemberRateInput,
	today: Date
): { currency: string; date: Date; rate: string } | MemberRateRefusal {
	if (
		input.currency === ANCHOR_CURRENCY ||
		denominationOf(input.currency)?.currency !== input.currency
	)
		return 'currency';
	if (!isStorableIsoDate(input.date)) return 'date';
	const date = new Date(`${input.date}T00:00:00.000Z`);
	// The screen caps the date at today; a later one would silently take over on that day.
	if (date > today) return 'date';
	const rate = parseRate(input.rate);
	if (!rate) return 'rate';
	return { currency: input.currency, date, rate };
}

/**
 * Stores the member's rate for one currency and date, replacing their own rate of that date. A new
 * date past {@link MAX_MEMBER_RATES} is refused (#1569); replacing a stored date is not.
 */
export async function setMemberRate(
	userId: string,
	input: MemberRateInput,
	today: Date
): Promise<'saved' | MemberRateRefusal> {
	const read = readMemberRate(input, today);
	if (typeof read === 'string') return read;
	const { currency, date, rate } = read;
	const key = { userId_currency_date: { userId, currency, date } };
	const [stored, count] = await Promise.all([
		prisma.memberRate.findUnique({ where: key, select: { id: true } }),
		prisma.memberRate.count({ where: { userId } })
	]);
	if (!stored && count >= MAX_MEMBER_RATES) return 'limit';
	await prisma.memberRate.upsert({
		where: key,
		create: { userId, currency, date, rate },
		update: { rate }
	});
	return 'saved';
}

export async function removeMemberRate(
	userId: string,
	id: string,
	client: TransactionClient = prisma
): Promise<'removed' | 'not-found'> {
	const { count } = await client.memberRate.deleteMany({ where: { id, userId } });
	return count === 1 ? 'removed' : 'not-found';
}

/**
 * Why a currency has no rate, as far as the stored ECB rows can tell: its newest rate is older than
 * a week, the ECB publishes other currencies but not this one, or nothing was fetched yet.
 */
export type MissingRate = 'stale' | 'not_published' | 'not_fetched';

export type ExchangeRatesScreen = {
	currencies: {
		currency: string;
		found: FoundRate | null;
		missing: MissingRate | null;
		waitingSince: Date | null;
	}[];
	typed: { id: string; currency: string; date: Date; rate: string }[];
};

/**
 * What the member's rates screen shows on `today`: each currency they use beyond the euro, with the
 * rate in force, and their typed rates.
 */
export async function exchangeRatesScreen(
	userId: string,
	today: Date
): Promise<ExchangeRatesScreen> {
	// Every table readNeed asks, scoped to this member: a currency only a budget carries still
	// needs a rate, and this form is the only place to type one.
	const query = {
		where: { userId, currency: { not: ANCHOR_CURRENCY } },
		select: { currency: true },
		distinct: ['currency' as const]
	};
	const [user, typed, ...inUse] = await Promise.all([
		prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { baseCurrency: true } }),
		prisma.memberRate.findMany({
			where: { userId },
			select: { id: true, currency: true, date: true, rate: true },
			orderBy: [{ currency: 'asc' }, { date: 'desc' }]
		}),
		prisma.account.findMany(query),
		prisma.transaction.findMany(query),
		prisma.netWorthAccount.findMany(query),
		prisma.netWorthSnapshot.findMany(query),
		prisma.monthlyBudget.findMany(query),
		prisma.savingsGoal.findMany(query)
	]);
	const codes = [...new Set([user.baseCurrency, ...inUse.flat().map((row) => row.currency)])]
		.filter((code) => code !== ANCHOR_CURRENCY)
		.sort();

	// The newest ECB rate per currency, at ANY age: `rateOn` must see a stale one to know it is
	// stale, or an older typed rate would win in its place (1452-note-1, F1).
	const [anyReference, ...newest] = await Promise.all([
		prisma.referenceRate.findFirst({ select: { currency: true } }),
		...codes.map((currency) =>
			prisma.referenceRate.findFirst({
				where: { currency, date: { lte: today } },
				orderBy: { date: 'desc' },
				select: { date: true, currency: true, rate: true }
			})
		)
	]);
	const reference = newest.filter((row) => row !== null);
	const waiting = await rowsWaiting(userId, codes, user.baseCurrency, today);
	return {
		currencies: codes.map((currency) => {
			const found = findRate({ member: typed, reference }, currency, today);
			const missing: MissingRate | null = found
				? null
				: reference.some((row) => row.currency === currency)
					? 'stale'
					: anyReference
						? 'not_published'
						: 'not_fetched';
			return { currency, found, missing, waitingSince: waiting.get(currency) ?? null };
		}),
		typed
	};
}

/**
 * Per currency, the date of the oldest row up to `today` that needs its rate and finds none, or
 * null: where a typed rate has to start for that row to be counted (critique 2026-12-04: a rate
 * dated today left every past row out). Every row is read, not the oldest only: a later row can
 * wait while an older one is covered (contradiction pass F1, F2). A row in another currency needs
 * its own rate and, when the base is not the euro, the base's; `rateOn` decides each, as `toBase`.
 */
async function rowsWaiting(
	userId: string,
	codes: readonly string[],
	base: string,
	today: Date
): Promise<Map<string, Date>> {
	// groupBy, not `distinct`: a GROUP BY in the engine, not every foreign row brought into memory.
	const rows = await prisma.transaction.groupBy({
		by: ['date', 'currency'],
		where: { userId, currency: { not: base }, date: { lte: today } },
		orderBy: { date: 'asc' }
	});
	if (rows.length === 0) return new Map();
	const rates = await loadRates(
		userId,
		rows.map((row) => row.currency),
		{ currency: base, exponent: 0 },
		rows[0].date,
		rows[rows.length - 1].date
	);
	return oldestWaiting(rows, codes, base, rates);
}
