import { prisma } from '$lib/server/db';
import {
	ANCHOR_CURRENCY,
	REFERENCE_RATE_MAX_AGE_DAYS,
	rateOn,
	type DatedRate
} from '$lib/domain/exchangeRate';
import type { RateLookup } from '$lib/domain/transferPair';

const DAY_MS = 86_400_000;

/**
 * The rates a set of dated amounts may need, read once, as a lookup by ISO day and currency
 * through `rateOn` (#1455): the member's own typed rates, scoped by `userId`, and the shared ECB
 * store over the days covered plus the week `rateOn` may read back. One currency only needs no
 * rate, so nothing is read.
 */
export async function loadRateLookup(
	userId: string,
	rows: readonly { date: string; currency: string }[]
): Promise<RateLookup> {
	const currencies = [...new Set(rows.map((row) => row.currency))];
	if (currencies.length < 2 || rows.length === 0) return () => null;
	const foreign = currencies.filter((currency) => currency !== ANCHOR_CURRENCY);
	const days = rows.map((row) => row.date).sort();
	const last = new Date(`${days.at(-1)}T00:00:00.000Z`);
	const first = new Date(
		Date.parse(`${days[0]}T00:00:00.000Z`) - REFERENCE_RATE_MAX_AGE_DAYS * DAY_MS
	);
	const select = { date: true, currency: true, rate: true } as const;
	const [member, window, ...before] = await Promise.all([
		// A typed rate applies at any age, so its lower bound is open.
		prisma.memberRate.findMany({
			where: { userId, currency: { in: foreign }, date: { lte: last } },
			select
		}),
		prisma.referenceRate.findMany({
			where: { currency: { in: foreign }, date: { gte: first, lte: last } },
			select
		}),
		// And the newest ECB rate before the window, at ANY age: `rateOn` must see a stale one to
		// answer null rather than an older typed rate (1452-note-1 F1, pass 1455-note-1 4a).
		...foreign.map((currency) =>
			prisma.referenceRate.findFirst({
				where: { currency, date: { lt: first } },
				orderBy: { date: 'desc' },
				select
			})
		)
	]);
	const reference: DatedRate[] = [...window, ...before.filter((row) => row !== null)];

	const seen = new Map<string, string | null>();
	return (isoDay, currency) => {
		const key = `${isoDay}|${currency}`;
		if (!seen.has(key)) {
			const found = rateOn(new Date(`${isoDay}T00:00:00.000Z`), currency, member, reference);
			seen.set(key, found?.rate ?? null);
		}
		return seen.get(key)!;
	};
}
