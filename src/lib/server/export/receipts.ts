import { error } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import { RECEIPT_LIST_HEADERS } from '$lib/domain/excelExport';
import { money } from '$lib/domain/money';
import { isPreviewable, RECEIPT_FORMATS } from '$lib/domain/receipts/file';
import { MAX_EXPORTED_RECEIPT_BYTES } from '$lib/domain/receipts/limits';
import { exportedFormat, type PhotoTarget } from '$lib/domain/receipts/photoFormats';
import { fileSizeText } from '$lib/i18n/fileSize';
import { displayAccountName } from '$lib/server/accounts/projection';
import type { Prisma } from '$lib/server/database/types';
import { openReceiptFile, presentReceiptFiles } from '$lib/server/receipts/storage';
import { anonymizeDetailText } from '$lib/server/transactions/anonymize';
import { collectAllTransactions } from '$lib/server/transactions/batch';
import type { TransactionScope } from '$lib/server/transactions/scope';
import { collectTransactionsMatchingQuery } from '$lib/server/transactions/search';
import { workbookStream, type Cell } from '$lib/server/xlsx/workbook';
import { archiveNames } from '$lib/server/zip/names';
import type { ArchiveFile } from '$lib/zip/stream';
import { signedCents } from './statements';

type Scope = Exclude<TransactionScope, { kind: 'invalid' }>;

const select = {
	date: true,
	label: true,
	amountCents: true,
	currency: true,
	exponent: true,
	type: true,
	account: { select: { name: true, nameKey: true, source: true, institution: true } },
	receipts: {
		select: { fileId: true, format: true, sizeBytes: true },
		orderBy: [{ createdAt: 'asc' }, { id: 'asc' }]
	}
} satisfies Prisma.TransactionSelect;

/**
 * The receipts of the transactions a scope holds (#1724), for the dialog's count and for the file.
 * The scope's own predicate names the member; narrowing it to the rows with a receipt first keeps a
 * search from reading every label again.
 */
export async function receiptsInScope(userId: string, scope: Scope) {
	const attached = { receipts: { some: {} } };
	const rows =
		scope.kind === 'scan'
			? await collectTransactionsMatchingQuery(
					{ AND: [scope.whereBeforeQuery, attached] },
					select,
					scope.query,
					scope.qMode
				)
			: await collectAllTransactions({ AND: [scope.where, attached] }, select);
	const present = rows.length > 0 ? await presentReceiptFiles(userId) : new Set<string>();
	const receipts = rows.flatMap(({ receipts, ...transaction }) =>
		receipts.map((receipt) => ({
			...receipt,
			transaction,
			// Not here: a restore still waits for it.
			fileId: receipt.fileId && present.has(receipt.fileId) ? receipt.fileId : null
		}))
	);
	const here = receipts.filter(({ fileId }) => fileId !== null);
	return {
		receipts,
		count: here.length,
		photos: here.filter(({ format }) => isPreviewable(format)).length,
		heic: here.filter(({ format }) => format === 'heic').length,
		bytes: here.reduce((sum, { sizeBytes }) => sum + sizeBytes, 0)
	};
}

type Found = Awaited<ReturnType<typeof receiptsInScope>>;

/** Asked before anything is written: once the first byte has left, a refusal has no words. */
export function refuseTooManyReceipts({ bytes }: Found): void {
	if (bytes <= MAX_EXPORTED_RECEIPT_BYTES) return;
	const max = fileSizeText(MAX_EXPORTED_RECEIPT_BYTES, getLocale());
	error(413, m.export_error_receipts_too_large({ max }));
}

/**
 * The export's own files, then each receipt named by its day and label, then the list that says
 * which file belongs to which transaction. The list comes last, so it names what really left: a
 * receipt deleted during the download is said to be missing.
 *
 * With `photos` the list gives each photo the name it has once turned into that format. The files
 * themselves leave as they are stored, under the name their content earns: turning a photo takes a
 * decoder, which the browser has and this server does not (`$lib/receipts/exportPhotos`).
 */
export function withReceipts(
	userId: string,
	own: Iterable<ArchiveFile>,
	{ receipts }: Found,
	photos: PhotoTarget | null = null
): AsyncIterable<ArchiveFile> {
	// Every word is chosen here: the files are written once the request, and the language it carries,
	// are gone.
	const folder = m.receipts_heading();
	const missing = m.receipts_file_missing();
	const headers = RECEIPT_LIST_HEADERS[getLocale()];
	// Made to be sent, like the PDF, so card and account numbers are masked the same way.
	const labels = receipts.map(({ transaction }) =>
		anonymizeDetailText(transaction.label, Infinity)
	);
	const names = archiveNames(
		receipts.map(({ transaction: { date }, format }, index) => ({
			name: `${date.toISOString().slice(0, 10)} ${labels[index]}`,
			extension: RECEIPT_FORMATS[format].extension
		})),
		folder
	);
	// No two names differ by their extension alone, so changing it keeps them apart.
	const listed = names.map((name, index) => {
		const { extension } = RECEIPT_FORMATS[exportedFormat(receipts[index].format, photos)];
		return `${name.slice(0, name.lastIndexOf('.'))}.${extension}`;
	});
	const accounts = receipts.map(({ transaction }) => displayAccountName(transaction.account));

	return (async function* () {
		yield* own;
		// The transactions they were made from are not kept for as long as the receipts take.
		own = [];
		const rows: Cell[][] = [];
		for (const [index, { fileId, transaction }] of receipts.entries()) {
			const file = fileId ? await openReceiptFile(userId, fileId) : null;
			if (file) yield { name: `${folder}/${names[index]}`, bytes: file.stream };
			rows.push([
				{ kind: 'day', value: transaction.date },
				{ kind: 'text', value: labels[index] },
				{
					kind: 'amount',
					value: money(signedCents(transaction), transaction.currency, transaction.exponent)
				},
				{ kind: 'text', value: transaction.currency },
				{ kind: 'text', value: accounts[index] },
				{ kind: 'text', value: file ? listed[index] : missing }
			]);
		}
		yield {
			name: `${folder}.xlsx`,
			bytes: workbookStream({
				name: folder,
				columns: headers.map((header, index) => ({
					header,
					width: [12, 40, 14, 10, 24, 48][index]
				})),
				rows
			})
		};
	})();
}
