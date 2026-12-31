import type { ImportSort } from '$lib/domain/importSort';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import { displayAccountName } from '$lib/server/accounts/projection';
import { creationOrder, namedPage } from '$lib/server/database/longList';
import { prisma } from '$lib/server/db';

const HISTORY_SELECT = {
	id: true,
	fileName: true,
	source: true,
	profile: true,
	rowCount: true,
	duplicateRows: true,
	invalidRows: true,
	periodStart: true,
	periodEnd: true,
	createdAt: true,
	/**
	 * WHICH ACCOUNT THIS IMPORT LANDED ON, which is the question `/imports` could not answer
	 * before piece 4 gave `ImportBatch` an `accountId`.
	 *
	 * Reached through the batch's own relation, so the outer `userId` is what scopes it. The
	 * four columns are exactly what `displayAccountName` reads: the generic bucket's stored
	 * name is a lookup key rather than a sentence, and this list must not be the one screen
	 * that shows it raw.
	 *
	 * Nullable, and legitimately so: a batch imported before the column existed carries no
	 * account, and the pill is simply absent on that row rather than saying « aucun », which
	 * would be a claim about where the rows went.
	 */
	account: {
		select: { name: true, nameKey: true, source: true, institution: true }
	},
	// The correspondance this batch was read through, for the plate's §3.7 block. Reached
	// through the batch's own relation, so the `userId` on the outer where clause is what
	// scopes it: a mapping is never looked up by fingerprint here, and the fingerprint is
	// exactly the key that would read another customer of the same bank.
	columnMapping: {
		select: { id: true, createdAt: true, useCount: true }
	}
} as const;

/**
 * One page of the imports history (#1879), found by file or account. By date the database reads the
 * page. By file the names are read whole: a file without one shows a sentence, and « statement-10 »
 * comes after « statement-9 », which no engine does.
 */
export function importsPage(
	userId: string,
	asked: {
		search: string;
		page: string | null;
		perPage: number;
		sort: ImportSort;
		/** These imports alone. */
		only?: string[];
	}
) {
	const { key, dir } = asked.sort;
	const where = { userId, ...(asked.only && { AND: { id: { in: asked.only } } }) };
	const way = key === 'date' ? dir : 'desc';
	const collator = new Intl.Collator(getLocale(), { numeric: true, sensitivity: 'base' });
	const nameOf = (batch: { fileName: string | null }) =>
		batch.fileName ?? m.imports_default_file_name();
	return namedPage(asked, {
		count: (take) => prisma.importBatch.count({ where, take }),
		names: () =>
			prisma.importBatch.findMany({
				where,
				orderBy: creationOrder(false, way),
				select: { id: true, fileName: true, account: HISTORY_SELECT.account }
			}),
		textsOf: (batch) => [nameOf(batch), batch.account && displayAccountName(batch.account)],
		read: async (among, window, more) => {
			const batches = await prisma.importBatch.findMany({
				where: { ...where, ...among },
				orderBy: creationOrder(more, way),
				...window,
				select: HISTORY_SELECT
			});
			// The live count of `importedCount.ts`, asked for these rows alone: with `_count` in the
			// select, Prisma counts the transactions of every import before it keeps one page.
			const counts = await prisma.transaction.groupBy({
				by: ['importBatchId'],
				where: { userId, importBatchId: { in: batches.map(({ id }) => id) } },
				_count: { _all: true }
			});
			const countOf = new Map(counts.map((row) => [row.importBatchId, row._count._all]));
			return batches.map((batch) => ({
				...batch,
				_count: { transactions: countOf.get(batch.id) ?? 0 }
			}));
		},
		// Files of one name stay newest first, both ways.
		order:
			key === 'file'
				? (a, b) => (dir === 'asc' ? 1 : -1) * collator.compare(nameOf(a), nameOf(b))
				: undefined
	});
}
