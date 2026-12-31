import { setImmediate as nextTurn } from 'node:timers/promises';
import { prisma } from '$lib/server/db';
import { underlyingClient, withPlainMoney } from '../database/plainRows.ts';
import type { Prisma, TransactionPayload } from '../database/types.ts';

/**
 * Bounds how many parent rows one `findMany` may fetch when its `select` can carry a to-many
 * relation (currently only `splits`, via EFFECTIVE_CATEGORY_SELECT — see nature.ts). Prisma
 * resolves a to-many with a SECOND query carrying one host parameter per parent row
 * (`WHERE transactionId IN (?, ?, …)`), and SQLite refuses a query once its parameter count is
 * exceeded.
 *
 * MEASURED, not assumed: against this schema, on SQLite, `findMany` with EFFECTIVE_CATEGORY_SELECT
 * passes at `take=997` and fails at `take=998` with
 * `PrismaClientKnownRequestError: ... The query parameter limit supported by your database is
 * exceeded.` (see parameterLimit.db-smoke.ts, which reproduces both sides of that boundary). The identical
 * select minus `splits` never failed up to `take=2000` — the cap only exists because of the
 * to-many join.
 *
 * 500 is chosen with margin under the measured 997/998 boundary — a different SQLite build could
 * plausibly ship a lower SQLITE_MAX_VARIABLE_NUMBER than this one's — and is trivially safe on the
 * other two providers: PostgreSQL allows 32 767 host parameters per query and MariaDB 65 535, so a
 * batch this size costs those two engines nothing but an extra round trip they can easily afford.
 * This is a single conservative constant rather than a per-provider one for that reason: SQLite is
 * the only engine where the number is load-bearing, and 500 clears its boundary by roughly 2x.
 */
const DEFAULT_BATCH_SIZE = 500;

export interface ForEachTransactionBatchOptions {
	batchSize?: number;
	/** Direction for BOTH orderBy keys (date, then id). Default 'desc' matches every pre-existing
	 *  caller of this function; pass 'asc' only when a caller's own contract requires it. */
	order?: 'asc' | 'desc';
	/** `false` for a scan whose result is WRITTEN with nothing read again: on SQLite the pause would let
	 *  a change in between it and its write. The scan then holds the server to its end there. */
	pauseBetween?: boolean;
}

/**
 * Batched scan over prisma.transaction rows matching `where`, for callers that need
 * JS-side evaluation (rule matching, a regular expression) which cannot be expressed in SQL — avoids
 * loading the full per-user history into memory at once (see CLAUDE.md technical debt:
 * rawForClassify without take). Ordered by (date, id), both in the same direction, so each
 * batch resumes exactly after the last one even when many rows share a date, and still does when
 * that last row is deleted, moved or no longer matches in between (#1858). The batches are separate
 * queries, not one snapshot: a row whose date changes during the scan can be read twice, or not at
 * all.
 *
 * `onBatch` is called once per batch; return `false` from it to stop early. Other requests are served
 * between two batches, on every engine, so never call this inside a transaction.
 *
 * The batch size is also the bound described at DEFAULT_BATCH_SIZE above: every caller of this
 * function shares that cap, whether or not its own `select` currently carries `splits`, so a
 * `select` gaining that relation later is protected without anyone having to remember to lower a
 * batch size at the new call site.
 *
 * The 4th argument accepts a bare `number` as well as `ForEachTransactionBatchOptions`, purely so
 * every pre-existing caller passing a raw batch size keeps compiling unchanged; new callers that
 * also need `order` pass the options form.
 *
 * THE MEMORY CLAIM IN THE FIRST PARAGRAPH IS ABOUT THIS FUNCTION AND NOT ABOUT
 * `collectAllTransactions` BELOW, which accumulates the whole result set by design. A reader who
 * follows that helper's "see its docstring" pointer up here must not take the memory bound with
 * them: what the helper inherits is the QUERY WIDTH bound, and nothing else. The three reads
 * converted to it hold exactly what they held before.
 */
export async function forEachTransactionBatch<Select extends Prisma.TransactionSelect>(
	where: Prisma.TransactionWhereInput,
	select: Select,
	onBatch: (rows: Array<TransactionPayload<Select>>) => void | false | Promise<void | false>,
	options: number | ForEachTransactionBatchOptions = {}
): Promise<void> {
	const {
		batchSize = DEFAULT_BATCH_SIZE,
		order = 'desc',
		pauseBetween = true
	}: ForEachTransactionBatchOptions = typeof options === 'number'
		? { batchSize: options }
		: options;
	const read = async (from: Pick<Prisma.TransactionFindManyArgs, 'where' | 'cursor' | 'skip'>) =>
		withPlainMoney(
			await underlyingClient(prisma).transaction.findMany({
				...from,
				select: { ...select, date: true, id: true } as Select,
				orderBy: [{ date: order }, { id: order }],
				take: batchSize
			}),
			'Transaction'
		);
	let last: Position | undefined;

	for (;;) {
		const from: Prisma.TransactionWhereInput =
			last && order === 'desc' ? { AND: [where, startingAround(last)] } : where;
		let rows = await read(last ? { where: from, cursor: { id: last.id }, skip: 1 } : { where });
		// Asked after the read, so that a change just before it is seen.
		if (last && !(await isStillAt(where, last))) {
			// AND, never a spread: the caller's own `date` or `OR` must hold in every batch.
			rows = await read({ where: { AND: [from, afterPosition(last, order)] } });
		}

		if (rows.length === 0) return;

		const { date, id } = rows[rows.length - 1] as unknown as Position;
		last = { date, id };

		const result = await onBatch(rows as Array<TransactionPayload<Select>>);
		if (result === false) return;

		if (rows.length < batchSize) return;
		// SQLite's driver answers without leaving the current turn: without this pause no other
		// request is served before the last batch (#1876).
		if (pauseBetween) await nextTurn();
	}
}

interface Position {
	date: Date;
	id: string;
}

/**
 * Whether a row still stands where it was read, in the caller's filter. `cursor: { id }` finds
 * nothing once its row is deleted, and an empty batch reads as the end (#1858); it resumes from the
 * new place of a moved row, and `skip: 1` drops the next row when this one left the filter.
 */
async function isStillAt(
	where: Prisma.TransactionWhereInput,
	{ date, id }: Position
): Promise<boolean> {
	const row = await prisma.transaction.findFirst({
		where: { AND: [where, { id }] },
		select: { date: true }
	});
	// `Object.is`: a date that JavaScript cannot represent reads as NaN both times.
	return row !== null && Object.is(row.date.getTime(), date.getTime());
}

/**
 * The rows after a position in the (date, id) order, for when its row no longer serves. Not the usual path:
 * MariaDB can hold a year (0050) that reads back as another (1950), and a scan resumed from the
 * date read would then go back and never end, where the row itself is always right.
 */
function afterPosition(
	{ date, id }: Position,
	order: 'asc' | 'desc'
): Prisma.TransactionWhereInput {
	const beyond = order === 'desc' ? 'lt' : 'gt';
	return { OR: [{ date: { [beyond]: date } }, { date, id: { [beyond]: id } }] };
}

const DAY_MS = 86_400_000;

/**
 * Where a descending batch starts, for the index only: the cursor alone decides which rows come.
 * Prisma compares a cursor with a subquery, and SQLite then walks the index from its first row, which
 * made each batch slower than the one before (184 s for a million rows).
 *
 * One day wide, since SQLite compares dates as text and one instant can be written in two ways.
 * Nothing at the two ends of the calendar, where the text of a year sorts differently or no date can
 * be built. Not for an ascending scan: a year MariaDB reads back as a later one would skip rows.
 */
function startingAround({ date }: Position): Prisma.TransactionWhereInput {
	const year = date.getUTCFullYear();
	return year >= 1 && year < 9999 ? { date: { lte: new Date(date.getTime() + DAY_MS) } } : {};
}

/**
 * Collects every `where`-matching row into one array, for callers that need the whole set
 * materialized (a CSV dump, a per-category aggregate over a date range) rather than a callback
 * per batch. Never issues a query wider than forEachTransactionBatch's own cap — see its
 * docstring — so a `select` spreading EFFECTIVE_CATEGORY_SELECT is safe here regardless of how
 * many rows `where` matches.
 */
export async function collectAllTransactions<Select extends Prisma.TransactionSelect>(
	where: Prisma.TransactionWhereInput,
	select: Select,
	options: ForEachTransactionBatchOptions = {}
): Promise<Array<TransactionPayload<Select>>> {
	const rows: Array<TransactionPayload<Select>> = [];
	await forEachTransactionBatch(
		where,
		select,
		(batch) => {
			rows.push(...batch);
		},
		options
	);
	return rows;
}
