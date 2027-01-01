import type { PrismaClient } from '../database/types.ts';
import { resolveDatabaseProvider } from '../database/provider.ts';
import { LONG_TRANSACTION_OPTIONS } from '../dbTransaction.ts';
import { foldForSearch } from './searchText.ts';

/**
 * Fills `Transaction.labelFolded` on the rows that have none (#1904): those from before the column,
 * and those an older version added after a rollback. Only such rows are touched, so it can be cut and
 * started again.
 */
export interface SearchTextBackfillOptions {
	prisma: PrismaClient;
	onProgress?: (written: number) => void;
	/** Injected by the tests, which cannot seed a long history. */
	plainBatch?: number;
}

const BATCH = 1000;

/**
 * How many rows one statement of `fillPlainLabels` goes through. A server engine says nothing while
 * it works, and a connection silent for `SILENCE_LIMIT_MS` is closed (#2023): over a whole history on
 * a slow disk, one statement could pass it, at every start.
 */
const PLAIN_BATCH = 50_000;

export async function hasPendingSearchTexts(prisma: PrismaClient): Promise<boolean> {
	return (
		(await prisma.transaction.findFirst({
			where: { labelFolded: null },
			select: { id: true }
		})) !== null
	);
}

/** Returns how many rows were given their text. */
export async function runSearchTextBackfill({
	prisma,
	onProgress,
	plainBatch = PLAIN_BATCH
}: SearchTextBackfillOptions): Promise<number> {
	let written = 0;
	for (let after = ''; ;) {
		const until = await endOfPart(prisma, after, plainBatch);
		if (until === undefined) break;
		written += await fillPlainLabels(prisma, after, until);
		if (written > 0) onProgress?.(written);
		after = until;
	}

	// From one id to the next, so that the rows already filled are walked once and not at every batch.
	for (let last = ''; ;) {
		const rows = await prisma.transaction.findMany({
			where: { labelFolded: null, id: { gt: last } },
			select: { id: true, label: true, updatedAt: true },
			orderBy: { id: 'asc' },
			take: BATCH
		});
		if (rows.length === 0) return written;
		last = rows[rows.length - 1].id;

		await prisma.$transaction(async (tx) => {
			for (const { id, label, updatedAt } of rows) {
				await tx.transaction.updateMany({
					where: { id, labelFolded: null },
					// The row itself did not change.
					data: { labelFolded: foldForSearch(label), updatedAt }
				});
			}
		}, LONG_TRANSACTION_OPTIONS);
		written += rows.length;
		onProgress?.(written);
	}
}

/** The id that ends the next part, the last row's when fewer remain; none once all are behind. */
async function endOfPart(
	prisma: PrismaClient,
	after: string,
	size: number
): Promise<string | undefined> {
	const rest = { where: { id: { gt: after } }, select: { id: true } } as const;
	const end =
		(await prisma.transaction.findFirst({ ...rest, orderBy: { id: 'asc' }, skip: size - 1 })) ??
		(await prisma.transaction.findFirst({ ...rest, orderBy: { id: 'desc' } }));
	return end?.id;
}

/**
 * The labels made only of printable ASCII, one statement for each part: there `foldForSearch` is `lower(trim())`
 * on every engine, and banks write most of their labels so. Row by row, a million takes minutes. A
 * label with one of the characters `foldForSearch` replaces is left to it.
 *
 * Bytes are compared, never letters through a collation, which can hold « ſ » for « s ».
 */
function fillPlainLabels(prisma: PrismaClient, after: string, until: string): Promise<number> {
	switch (resolveDatabaseProvider(process.env)) {
		case 'sqlite':
			return prisma.$executeRaw`
				UPDATE "Transaction" SET "labelFolded" = lower(trim("label"))
				WHERE "labelFolded" IS NULL AND "label" NOT GLOB '*[^ -~]*' AND instr("label", char(0)) = 0
					AND instr("label", '%') = 0 AND instr("label", '_') = 0 AND instr("label", char(92)) = 0
					AND "id" > ${after} AND "id" <= ${until}`;
		case 'postgresql':
			return prisma.$executeRaw`
				UPDATE "Transaction" SET "labelFolded" = lower(trim("label") COLLATE "C")
				WHERE "labelFolded" IS NULL AND "label" COLLATE "C" !~ '[^ -~]'
					AND strpos("label", '%') = 0 AND strpos("label", '_') = 0 AND strpos("label", chr(92)) = 0
					AND "id" > ${after} AND "id" <= ${until}`;
		case 'mysql':
			return prisma.$executeRaw`
				UPDATE \`Transaction\` SET \`labelFolded\` = LOWER(TRIM(\`label\`))
				WHERE \`labelFolded\` IS NULL AND LENGTH(\`label\`) = CHAR_LENGTH(\`label\`)
					AND \`label\` NOT REGEXP '[[:cntrl:]]' AND INSTR(\`label\`, '%') = 0
					AND INSTR(\`label\`, '_') = 0 AND INSTR(\`label\`, CHAR(92)) = 0
					AND \`id\` > ${after} AND \`id\` <= ${until}`;
	}
}
