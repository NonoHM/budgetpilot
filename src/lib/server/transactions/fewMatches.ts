import { prisma } from '$lib/server/db';
import type { Prisma } from '../database/types.ts';

/** Ids that fit in every query that uses them: SQLite takes 999 parameters. */
const FEW = 500;

/**
 * The same rows, named by their ids when a search matches few of them (#1904), or `null` for none.
 *
 * To give the newest matches, MariaDB walks the member's rows by date and opens each one: over 15 s
 * among a million when a word is rare. Asked for them in no order, it reads the table once (1.4 s).
 * With many matches the walk stops early, and the scope stays as it is.
 */
export async function namedWhenFew(
	userId: string,
	where: Prisma.TransactionWhereInput,
	count: number
): Promise<Prisma.TransactionWhereInput | null> {
	if (count === 0) return null;
	if (count > FEW) return where;
	const rows = await prisma.transaction.findMany({ where, select: { id: true } });
	// More only if rows came in since the count.
	return rows.length > FEW ? where : { userId, id: { in: rows.map(({ id }) => id) } };
}
