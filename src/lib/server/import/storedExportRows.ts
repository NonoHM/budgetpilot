import { prisma } from '$lib/server/db';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { rescaleMinorUnits, type Denomination } from '$lib/domain/money';
import { resolveTransactionType } from '$lib/server/transactions/totals';
import { foldLabelForSource } from './dedupeRecompute';
import type { ImportedTransaction } from './types';
import { sanitizeImportedText } from './utils/safety';

export interface UnstoredRows {
	/** The rows left to write. */
	transactions: ImportedTransaction[];
	/** Key hashes held by paired rows of the destination: the rows left must not be numbered on them. */
	takenKeyHashes: ReadonlySet<string>;
}

/**
 * The rows left to write once each line of our own export has been paired with the stored
 * transaction it describes (`exportedSource`). The deduplication key cannot always do it:
 *
 * - a transaction added by hand and a statement adjustment have no key, on purpose: a row no file
 *   produced must not compete with the rows a file does (#1183);
 * - a file covering several accounts names none and lands in the CSV account, as does one whose
 *   account was renamed, while the key holds the account a row was stored in (#1808);
 * - a label the export guards, a bank reference or a deleted twin give the exported line another key
 *   than the stored row.
 *
 * The export says which source each line came from, so it is compared on its content, against
 * stored rows of the same source only.
 *
 * - One stored row pairs with one line: two identical expenses with one stored write one, and a
 *   payment held in two accounts, two lines of the file, stays two.
 * - In any account, unless the file names the destination: its rows are then looked for there
 *   alone, so one deleted from it comes back beside an identical row of another account. A name can
 *   be shared or reused, so the destination must also hold at least one of the lines.
 * - The ordinal of a paired row stays taken, or the next identical line would be numbered on it and
 *   skipped.
 * - Called BEFORE the ordinals are assigned, by the write and by the repeat warning alike, so both
 *   number the same rows.
 *
 * A file with no such line, a bank statement or a sync, is returned as is, with no query: two
 * accounts are still never compared for those.
 *
 * @param accountId The destination, or null when it does not exist yet.
 */
export async function withoutStoredExportRows(
	userId: string,
	transactions: ImportedTransaction[],
	bucket: Denomination,
	accountId: string | null
): Promise<UnstoredRows> {
	const days = transactions.filter((row) => row.exportedSource).map((row) => row.date);
	if (days.length === 0) return { transactions, takenKeyHashes: new Set() };
	days.sort();
	const end = new Date(`${days[days.length - 1]}T00:00:00.000Z`);
	end.setUTCDate(end.getUTCDate() + 1);

	const stored = await prisma.transaction.findMany({
		where: {
			userId,
			currency: bucket.currency,
			date: { gte: new Date(`${days[0]}T00:00:00.000Z`), lt: end }
		},
		select: {
			source: true,
			date: true,
			label: true,
			amountCents: true,
			exponent: true,
			type: true,
			accountId: true,
			dedupeKeyHash: true
		}
	});

	const available = new Map<string, typeof stored>();
	for (const row of stored) {
		const key = contentKey(
			row.source.toLowerCase(),
			row.date.toISOString().slice(0, 10),
			// As the import rewrites it: control characters dropped, spaces collapsed.
			sanitizeImportedText(row.label),
			rescaleMinorUnits(Number(row.amountCents), row.exponent, bucket.exponent),
			resolveTransactionType({ ...row, amountCents: Number(row.amountCents) })
		);
		if (!key) continue;
		const alike = available.get(key);
		if (alike) alike.push(row);
		else available.set(key, [row]);
	}

	const alikeOf = (row: ImportedTransaction) => {
		if (!row.exportedSource) return [];
		const amount = rescaleMinorUnits(row.amountCents, row.exponent, bucket.exponent);
		const key = contentKey(row.exportedSource, row.date, row.label, amount, row.metadata.type);
		return (key && available.get(key)) || [];
	};
	const inDestination = (row: (typeof stored)[number]) => row.accountId === accountId;
	const inDestinationOnly =
		(await namesAccount(userId, transactions, accountId)) &&
		transactions.some((row) => alikeOf(row).some(inDestination));

	const takenKeyHashes = new Set<string>();
	const left = transactions.filter((row) => {
		const alike = alikeOf(row);
		const found = inDestinationOnly ? alike.findIndex(inDestination) : alike.length - 1;
		if (found < 0) return true;
		const [paired] = alike.splice(found, 1);
		if (paired.dedupeKeyHash && inDestination(paired)) takenKeyHashes.add(paired.dedupeKeyHash);
		return false;
	});
	return { transactions: left, takenKeyHashes };
}

/** Whether the export these rows come from names the account they are about to land in. */
async function namesAccount(
	userId: string,
	transactions: ImportedTransaction[],
	accountId: string | null
): Promise<boolean> {
	const named = transactions.find((row) => row.exportedAccount)?.exportedAccount;
	if (!named || !accountId) return false;
	const destination = await prisma.account.findFirst({
		where: { id: accountId, userId },
		select: { name: true }
	});
	return destination !== null && computeNameKey(destination.name) === computeNameKey(named);
}

/** Null when the amount has no exact value in the destination's unit: nothing to compare. */
function contentKey(
	source: string,
	date: string,
	label: string,
	amount: number | null,
	type: string
): string | null {
	if (amount === null) return null;
	// The export puts an apostrophe before a formula character, inside the label too, and the import
	// keeps it (`exportCsv.ts`, #653). Dropped on both sides, so neither guard hides a match: two
	// labels that differ by an apostrophe alone, on the same day and amount, read as one.
	const words = foldLabelForSource('csv', label.replaceAll("'", ''));
	return JSON.stringify([source, date, words, Math.abs(amount), type]);
}
