import { error } from '@sveltejs/kit';
import { prisma } from '$lib/server/db';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import { categoryDisplayName } from '$lib/domain/categoryLabels';
import { EXCEL_EXPORT_HEADERS } from '$lib/domain/excelExport';
import { money } from '$lib/domain/money';
import { natureLabel } from '$lib/domain/natureLabels';
import { TRANSACTION_NATURES } from '$lib/domain/transaction';
import { displayAccountName } from '$lib/server/accounts/projection';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { anonymizeDetailText, maskGroupedNumbers } from '$lib/server/transactions/anonymize';
import { exportLinesOf } from '$lib/server/transactions/exportLines';
import { workbookStream, type Cell } from '$lib/server/xlsx/workbook';
import type { ExportWriter } from './formats';
import { EXPORT_LINE_SELECT, readExportRows } from './rows';

/**
 * More than 13 years at ten transactions a day. A sheet holds 1 048 576 lines, and a transaction
 * gives at most 20 (`MAX_SPLITS_PER_TRANSACTION`), so a workbook under this always opens whole.
 */
export const EXCEL_MAX_TRANSACTIONS = 50_000;

const select = {
	...EXPORT_LINE_SELECT,
	notes: true,
	tags: { select: { tag: { select: { name: true } } } },
	splits: {
		...EXPORT_LINE_SELECT.splits,
		select: { ...EXPORT_LINE_SELECT.splits.select, note: true }
	}
} as const;

/** In the order of `EXCEL_EXPORT_HEADERS`. */
const WIDTHS = [12, 40, 22, 14, 10, 18, 24, 24, 40, 8];

const text = (value: string | null | undefined): Cell => (value ? { kind: 'text', value } : null);

/** For reading: the words of the screen, in the member's language. The CSV is the one that reimports. */
export const writeXlsx: ExportWriter['write'] = async (userId, scope) => {
	// Before the read where the database can count, after it where only the read can.
	if (scope.kind === 'sql') refusePast(await prisma.transaction.count({ where: scope.where }));
	const [{ natures, transactions }, accounts] = await Promise.all([
		readExportRows(userId, scope, select),
		prisma.account.findMany({
			where: { userId },
			select: { id: true, name: true, nameKey: true, source: true, institution: true }
		})
	]);
	refusePast(transactions.length);

	// Every word is chosen here: the rows below are written once the request, and the language it
	// carries, are gone.
	const locale = getLocale();
	const accountNames = new Map(
		accounts.map((account) => [account.id, displayAccountName(account)])
	);
	const natureNames = new Map(TRANSACTION_NATURES.map((nature) => [nature, natureLabel(nature)]));
	const { category } = scope.filters;
	const categoryKey = category ? computeNameKey(category) : null;

	function* rows(): Generator<Cell[]> {
		for (const row of transactions) {
			// Masked as on the detail panel, since an import may have put a reference or a card number
			// there. An import also repeats the label there when the file has nothing else.
			const note =
				row.notes === row.label
					? null
					: anonymizeDetailText(maskGroupedNumbers(row.notes ?? ''), Infinity);
			const tags = row.tags.map(({ tag }) => tag.name).sort((a, b) => a.localeCompare(b, locale));
			for (const { allocation, amountCents, index, count } of exportLinesOf(
				row,
				natures,
				categoryKey
			)) {
				yield [
					{ kind: 'day', value: row.date },
					text(row.label),
					text(categoryDisplayName(allocation.category, locale)),
					{ kind: 'amount', value: money(amountCents, row.currency, row.exponent) },
					text(row.currency),
					text(natureNames.get(allocation.nature)),
					text(accountNames.get(row.accountId)),
					text(tags.join(', ')),
					text([row.splits[index]?.note, note].filter(Boolean).join('\n')),
					text(count > 1 ? `${index + 1}/${count}` : null)
				];
			}
		}
	}

	return {
		body: workbookStream({
			name: 'Transactions',
			columns: EXCEL_EXPORT_HEADERS[locale].map((header, index) => ({
				header,
				width: WIDTHS[index]
			})),
			rows: rows()
		}),
		transactions: transactions.length
	};
};

function refusePast(transactions: number): void {
	if (transactions > EXCEL_MAX_TRANSACTIONS)
		error(
			413,
			m.export_error_excel_too_many({ max: EXCEL_MAX_TRANSACTIONS.toLocaleString(getLocale()) })
		);
}
