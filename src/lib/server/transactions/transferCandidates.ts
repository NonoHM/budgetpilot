import { prisma } from '$lib/server/db';
import type { TransactionSource } from '$lib/domain/transaction';
import { Prisma } from '$lib/server/database/generated/sqlite/client';
import { resolveDatabaseProvider } from '$lib/server/database/provider';
import type { DatabaseProvider } from '$lib/server/database/provider';
import { resolveTransactionType } from './totals';

/** What closes the gap with a statement. It is no payment, so it is the side of no transfer. */
export const ADJUSTMENT = 'adjustment' satisfies TransactionSource;

/** The rows a transfer may be proposed for. */
const proposableLegs = (userId: string) => ({
	userId,
	transferPairId: null,
	splits: { none: {} },
	source: { not: ADJUSTMENT }
});

/** No `_count` of the parts: Prisma counts the whole table of parts to answer one (#1878). */
export const LEG_SELECT = {
	id: true,
	accountId: true,
	date: true,
	amountCents: true,
	type: true,
	currency: true,
	exponent: true,
	transferPairId: true
} as const;

const DAY_MS = 86_400_000;
/** How many of the newest rows say which currency is the member's main one. */
const SAMPLE = 200;
/** Ids or date ranges in one query: under every engine's parameter and expression limits. */
const IDS_PER_READ = 500;
const RANGES_PER_READ = 50;

/**
 * Every proposable leg that has at least one candidate, and few that have none (#1900): what
 * `proposeTransferPairs` needs, without the rest of the member's history.
 *
 * Leaving out a leg with no candidate changes no proposal, because candidacy goes both ways: such a
 * leg is in nobody's list. So this may return too much, never too little, and the domain decides.
 * Three reads:
 *
 * 1. the income and expense rows whose amounts and days match, whatever their currency or account;
 * 2. the few rows that comparison cannot judge: another currency or exponent than the member's
 *    main one (matched at a rate, or rescaled), or a direction held by the sign alone;
 * 3. the main-currency rows on the other side of those, inside their window.
 *
 * A member with much of their history outside their main currency still has much of it read. Rows
 * within the window of 9999-12-31 are left out on SQLite and MariaDB, which hold no later day. The
 * reads are not one snapshot: a row written between them can be missed until the next visit, and
 * `linkInside` checks both legs again before it links.
 */
export async function readCandidateLegs(userId: string, windowDays: number) {
	const main = await mainDenomination(userId);
	if (!main) return [];
	const legs = proposableLegs(userId);
	const [income, expense, odd] = await Promise.all([
		prisma.$queryRaw<{ id: string }[]>(matchedIncome(userId, windowDays)),
		prisma.$queryRaw<{ id: string }[]>(matchedExpense(userId, windowDays)),
		prisma.$queryRaw<{ id: string }[]>(oddLegs(userId, main))
	]);

	const read = (where: Prisma.TransactionWhereInput) =>
		prisma.transaction.findMany({ where: { AND: [legs, where] }, select: LEG_SELECT });
	const rows = new Map<string, Awaited<ReturnType<typeof read>>[number]>();
	const readIds = async (ids: string[]) => {
		for (const id of chunks(ids, IDS_PER_READ)) {
			for (const row of await read({ id: { in: id } })) rows.set(row.id, row);
		}
	};
	await readIds(odd.map(({ id }) => id));
	const oddRows = [...rows.values()];
	await readIds([...income, ...expense].map(({ id }) => id).filter((id) => !rows.has(id)));

	for (const [type, partners] of [
		['income', 'expense'],
		['expense', 'income']
	] as const) {
		const days = oddRows.filter((row) => resolveTransactionType(row) === partners);
		for (const ranges of chunks(windowsAround(days, windowDays), RANGES_PER_READ)) {
			for (const row of await read({ ...main, type, OR: ranges })) rows.set(row.id, row);
		}
	}
	return [...rows.values()];
}

/** The commonest currency of the newest rows. It decides how much is read, never the answer. */
async function mainDenomination(
	userId: string
): Promise<{ currency: string; exponent: number } | null> {
	const newest = await prisma.transaction.findMany({
		where: { userId },
		orderBy: { date: 'desc' },
		take: SAMPLE,
		select: { currency: true, exponent: true }
	});
	const counts = new Map<string, { of: (typeof newest)[number]; count: number }>();
	for (const of of newest) {
		const key = `${of.currency}|${of.exponent}`;
		counts.set(key, { of, count: (counts.get(key)?.count ?? 0) + 1 });
	}
	const [first] = [...counts.values()].sort((a, b) => b.count - a.count);
	return first ? { currency: first.of.currency, exponent: first.of.exponent } : null;
}

function chunks<T>(list: readonly T[], size: number): T[][] {
	const cut: T[][] = [];
	for (let i = 0; i < list.length; i += size) cut.push(list.slice(i, i + size));
	return cut;
}

/** The days within `windowDays` of these rows, as separate ranges in order. */
function windowsAround(
	rows: readonly { date: Date }[],
	windowDays: number
): { date: { gte: Date; lt: Date } }[] {
	const days = [...new Set(rows.map(({ date }) => Math.floor(date.getTime() / DAY_MS)))];
	const ranges: [number, number][] = [];
	for (const day of days.sort((a, b) => a - b)) {
		const last = ranges.at(-1);
		if (last && day - windowDays <= last[1]) last[1] = day + windowDays + 1;
		else ranges.push([day - windowDays, day + windowDays + 1]);
	}
	return ranges.map(([from, to]) => ({
		date: { gte: new Date(from * DAY_MS), lt: new Date(to * DAY_MS) }
	}));
}

/**
 * The SQL of the three engines, which differ in quoting, in date arithmetic, and in the word that
 * keeps the few income rows outside and the many expense rows inside, searched by the index
 * (userId, type, amountCents, date). Only these columns are named, so the table is never opened:
 * asking for the account or the link there cost MariaDB 15 s instead of 3 on 1,000,000 rows.
 */
interface Dialect {
	quote: string;
	join: Prisma.Sql;
	/** Midnight of the day `days` after that of `i.date`. */
	dayAfter: (days: number) => Prisma.Sql;
}

const DIALECTS: Record<DatabaseProvider, Dialect> = {
	// Dates are stored as text, day first, so a bare day sorts before every instant of that day.
	sqlite: {
		quote: '"',
		join: Prisma.sql`cross join`,
		dayAfter: (days) => Prisma.sql`date(i.date, ${`${days} days`})`
	},
	postgresql: {
		quote: '"',
		join: Prisma.sql`cross join`,
		dayAfter: (days) => Prisma.sql`date_trunc('day', i.date) + make_interval(days => ${days}::int)`
	},
	mysql: {
		quote: '`',
		join: Prisma.sql`straight_join`,
		dayAfter: (days) => Prisma.sql`date(i.date) + interval ${days} day`
	}
};

function dialect() {
	const { quote, join, dayAfter } = DIALECTS[resolveDatabaseProvider(process.env)];
	const name = (word: string) => Prisma.raw(`${quote}${word}${quote}`);
	return {
		table: name('Transaction'),
		user: name('userId'),
		amount: name('amountCents'),
		join,
		dayAfter
	};
}

// A manual expense may be stored negative and an imported one positive, so each amount is looked
// for under both signs. Two searches joined by `union`: PostgreSQL reads the whole table for `in`.
const SIGNS = [Prisma.sql`1`, Prisma.sql`-1`];

function matchedIncome(userId: string, windowDays: number): Prisma.Sql {
	const { table, user, amount, dayAfter } = dialect();
	const perSign = SIGNS.map(
		(sign) => Prisma.sql`
			select i.id from ${table} i
			where i.${user} = ${userId} and i.type = 'income' and i.${amount} <> 0
				and exists (
					select 1 from ${table} o
					where o.${user} = ${userId} and o.type = 'expense'
						and o.${amount} = ${sign} * i.${amount}
						and o.date >= ${dayAfter(-windowDays)} and o.date < ${dayAfter(windowDays + 1)}
				)`
	);
	return Prisma.join(perSign, ' union ');
}

/** From the distinct amounts and days, so many equal incomes never multiply the rows compared. */
function matchedExpense(userId: string, windowDays: number): Prisma.Sql {
	const { table, user, amount, join, dayAfter } = dialect();
	const perSign = SIGNS.map(
		(sign) => Prisma.sql`
			select o.id from (
				select distinct i.${amount} as amount,
					${dayAfter(-windowDays)} as opens, ${dayAfter(windowDays + 1)} as closes
				from ${table} i
				where i.${user} = ${userId} and i.type = 'income' and i.${amount} <> 0
			) k ${join} ${table} o
			where o.${user} = ${userId} and o.type = 'expense'
				and o.${amount} = ${sign} * k.amount and o.date >= k.opens and o.date < k.closes`
	);
	return Prisma.join(perSign, ' union ');
}

function oddLegs(userId: string, main: { currency: string; exponent: number }): Prisma.Sql {
	const { table, user } = dialect();
	return Prisma.sql`
		select id from ${table}
		where ${user} = ${userId} and (
			currency <> ${main.currency} or exponent <> ${main.exponent}
			or type is null or type not in ('income', 'expense')
		)`;
}
