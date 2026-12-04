import { prisma } from '$lib/server/db';
import { denominationOf } from '$lib/domain/currencies';
import {
	ANCHOR_CURRENCY,
	parseRate,
	rateOn,
	type DatedRate,
	type FoundRate
} from '$lib/domain/exchangeRate';
import { isStorableIsoDate } from '$lib/domain/transaction';

/**
 * The rates a member types (#1452). Every read and write names `userId` in the same where clause;
 * an id posted by the client that does not resolve for this member is refused as not found.
 */

export type MemberRateInput = { currency: string; date: string; rate: string };
export type MemberRateRefusal = 'currency' | 'date' | 'rate';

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

/** Stores the member's rate for one currency and date, replacing their own rate of that date. */
export async function setMemberRate(
	userId: string,
	input: MemberRateInput,
	today: Date
): Promise<'saved' | MemberRateRefusal> {
	const read = readMemberRate(input, today);
	if (typeof read === 'string') return read;
	const { currency, date, rate } = read;
	await prisma.memberRate.upsert({
		where: { userId_currency_date: { userId, currency, date } },
		create: { userId, currency, date, rate },
		update: { rate }
	});
	return 'saved';
}

export async function removeMemberRate(
	userId: string,
	id: string
): Promise<'removed' | 'not-found'> {
	const { count } = await prisma.memberRate.deleteMany({ where: { id, userId } });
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
	const waiting = await Promise.all(
		codes.map((currency) => oldestRowWaiting(userId, currency, user.baseCurrency, typed))
	);
	return {
		currencies: codes.map((currency, index) => {
			const found = rateOn(today, currency, typed, reference);
			const missing: MissingRate | null = found
				? null
				: reference.some((row) => row.currency === currency)
					? 'stale'
					: anyReference
						? 'not_published'
						: 'not_fetched';
			return { currency, found, missing, waitingSince: waiting[index] };
		}),
		typed
	};
}

/**
 * The date of the oldest row that needs `currency`'s rate and finds none, or null: where a typed
 * rate has to start for that row to be counted (critique 2026-12-04: a rate dated today left every
 * past row out). A row in the base needs nothing; a row in another currency needs its own rate and,
 * when the base is not the euro, the base's.
 */
async function oldestRowWaiting(
	userId: string,
	currency: string,
	base: string,
	typed: readonly DatedRate[]
): Promise<Date | null> {
	const oldest = await prisma.transaction.findFirst({
		where: { userId, currency: currency === base ? { not: base } : currency },
		orderBy: { date: 'asc' },
		select: { date: true }
	});
	if (!oldest) return null;
	const reference = await prisma.referenceRate.findFirst({
		where: { currency, date: { lte: oldest.date } },
		orderBy: { date: 'desc' },
		select: { date: true, currency: true, rate: true }
	});
	return rateOn(oldest.date, currency, typed, reference ? [reference] : []) ? null : oldest.date;
}
