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
import { COUNTED_ROWS, pageOf, SUMMARY_ROWS, type Paging } from '$lib/domain/paging';
import { loadReferenceRates } from './conversion';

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
 * Stores a rate for one currency and date and answers the one stored there after it: this one, or,
 * when `keep` is set, the one that was there first. A new date past {@link MAX_MEMBER_RATES} is
 * refused (#1569); a stored date is not.
 */
async function storeRate(
	userId: string,
	input: MemberRateInput,
	today: Date,
	keep: boolean
): Promise<{ asked: string; stored: string } | MemberRateRefusal> {
	const read = readMemberRate(input, today);
	if (typeof read === 'string') return read;
	const { currency, date, rate } = read;
	const key = { userId_currency_date: { userId, currency, date } };
	const [present, count] = await Promise.all([
		prisma.memberRate.findUnique({ where: key, select: { id: true } }),
		prisma.memberRate.count({ where: { userId } })
	]);
	if (!present && count >= MAX_MEMBER_RATES) return 'limit';
	const after = await prisma.memberRate.upsert({
		where: key,
		create: { userId, currency, date, rate },
		update: keep ? {} : { rate },
		select: { rate: true }
	});
	return { asked: rate, stored: after.rate };
}

/** Stores the member's rate for one currency and date, replacing their own rate of that date. */
export async function setMemberRate(
	userId: string,
	input: MemberRateInput,
	today: Date
): Promise<'saved' | MemberRateRefusal> {
	const result = await storeRate(userId, input, today, false);
	return typeof result === 'string' ? result : 'saved';
}

/** Puts a removed rate back, unless another was typed for its currency and date since: `taken`. */
export async function restoreMemberRate(
	userId: string,
	input: MemberRateInput,
	today: Date
): Promise<'saved' | 'taken' | MemberRateRefusal> {
	const result = await storeRate(userId, input, today, true);
	if (typeof result === 'string') return result;
	return result.stored === result.asked ? 'saved' : 'taken';
}

/** Removes one rate and answers what it was, for « Undo », or null when this member has no such one. */
export async function removeMemberRate(
	userId: string,
	id: string,
	client: TransactionClient = prisma
): Promise<TypedRate | null> {
	const rate = await client.memberRate.findFirst({ where: { id, userId }, select: typedRate });
	const { count } = await client.memberRate.deleteMany({ where: { id, userId } });
	return count === 1 ? rate : null;
}

/**
 * Why a currency has no rate, as far as the stored ECB rows can tell: its newest rate is older than
 * a week, the ECB publishes other currencies but not this one, or nothing was fetched yet.
 */
export type MissingRate = 'stale' | 'not_published' | 'not_fetched';

export type TypedRate = { id: string; currency: string; date: Date; rate: string };
const typedRate = { id: true, currency: true, date: true, rate: true } as const;

/** The member's latest rate for `currency` dated on or before `date`: the one `rateOn` picks. */
const newestTyped = (userId: string, currency: string, date: Date) =>
	prisma.memberRate.findFirst({
		where: { userId, currency, date: { lte: date } },
		orderBy: { date: 'desc' },
		select: typedRate
	});

/** One page of the member's typed rates, the latest day first, and the currencies they are in. */
export async function typedRatesPage(
	userId: string,
	currency: string | null,
	asked: string | null
): Promise<{ rates: TypedRate[]; paging: Paging; currencies: string[] }> {
	const where = { userId, ...(currency && { currency }) };
	const [counted, inUse] = await Promise.all([
		prisma.memberRate.count({ where, take: COUNTED_ROWS + 1 }),
		prisma.memberRate.groupBy({
			by: ['currency'],
			where: { userId },
			orderBy: { currency: 'asc' }
		})
	]);
	const { skip, take, ...paging } = pageOf(counted, asked);
	const rates = await prisma.memberRate.findMany({
		where,
		select: typedRate,
		orderBy: [{ date: 'desc' }, { currency: 'asc' }],
		skip,
		take
	});
	return { rates, paging, currencies: inUse.map((row) => row.currency) };
}

export type ExchangeRatesScreen = {
	currencies: {
		currency: string;
		found: FoundRate | null;
		/** The typed rate in force, or null when the one in force is the ECB's. */
		typedId: string | null;
		missing: MissingRate | null;
		waitingSince: Date | null;
	}[];
	/** The last ones typed, but for those in force. */
	typed: TypedRate[];
	/** How many are typed in all, those in force too. `COUNTED_ROWS` and one more at most. */
	total: number;
};

/**
 * What the member's rates screen shows on `today`: each currency they use beyond the euro, with the
 * rate in force, and the last rates they typed.
 */
export async function exchangeRatesScreen(
	userId: string,
	today: Date,
	/** One not used yet, which a price is about to be typed in (#1460). */
	asked: string | null = null
): Promise<ExchangeRatesScreen> {
	// Every table readNeed asks, scoped to this member: a currency only a budget carries still
	// needs a rate, and this form is the only place to type one.
	const query = {
		where: { userId, currency: { not: ANCHOR_CURRENCY } },
		select: { currency: true },
		distinct: ['currency' as const]
	};
	const [user, quoted, ...inUse] = await Promise.all([
		prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { baseCurrency: true } }),
		prisma.investmentPosition.findMany({
			where: { userId, quotedCurrency: { not: null } },
			select: { quotedCurrency: true },
			distinct: ['quotedCurrency']
		}),
		prisma.account.findMany(query),
		prisma.transaction.findMany(query),
		prisma.netWorthAccount.findMany(query),
		prisma.netWorthSnapshot.findMany(query),
		prisma.monthlyBudget.findMany(query),
		prisma.savingsGoal.findMany(query)
	]);
	const codes = [
		...new Set([
			user.baseCurrency,
			...inUse.flat().map((row) => row.currency),
			...quoted.flatMap((row) => row.quotedCurrency ?? []),
			...(asked ? [asked] : [])
		])
	]
		.filter((code) => code !== ANCHOR_CURRENCY)
		.sort();

	// The newest ECB rate per currency, at ANY age: `rateOn` must see a stale one to know it is
	// stale, or an older typed rate would win in its place (1452-note-1, F1).
	const [anyReference, newest, own, waiting] = await Promise.all([
		prisma.referenceRate.findFirst({ select: { currency: true } }),
		Promise.all(
			codes.map((currency) =>
				prisma.referenceRate.findFirst({
					where: { currency, date: { lte: today } },
					orderBy: { date: 'desc' },
					select: { date: true, currency: true, rate: true }
				})
			)
		),
		Promise.all(codes.map((currency) => newestTyped(userId, currency, today))),
		rowsWaiting(userId, codes, user.baseCurrency, today)
	]);
	const reference = newest.filter((row) => row !== null);
	const member = own.filter((row) => row !== null);
	const currencies = codes.map((currency) => {
		const found = findRate({ member, reference }, currency, today);
		const missing: MissingRate | null = found
			? null
			: reference.some((row) => row.currency === currency)
				? 'stale'
				: anyReference
					? 'not_published'
					: 'not_fetched';
		return {
			currency,
			found,
			typedId:
				found?.source === 'member'
					? (member.find((row) => row.currency === currency)?.id ?? null)
					: null,
			missing,
			waitingSince: waiting.get(currency) ?? null
		};
	});
	const inForce = currencies.flatMap(({ typedId }) => typedId ?? []);
	const [typed, total] = await Promise.all([
		prisma.memberRate.findMany({
			where: { userId, id: { notIn: inForce } },
			select: typedRate,
			// A restore writes them all at once: the latest day then goes first.
			orderBy: [{ updatedAt: 'desc' }, { date: 'desc' }, { currency: 'asc' }],
			take: SUMMARY_ROWS
		}),
		prisma.memberRate.count({ where: { userId }, take: COUNTED_ROWS + 1 })
	]);
	return { currencies, typed, total };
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
	const reference = await loadReferenceRates(codes, rows[0].date, rows[rows.length - 1].date);
	return oldestWaiting(rows, codes, base, reference, (currency, date) =>
		newestTyped(userId, currency, date)
	);
}
