import { error } from '@sveltejs/kit';
import { prisma } from '$lib/server/db';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import { countedInIncomeAndExpense } from '$lib/domain/allocation';
import { categoryDisplayName } from '$lib/domain/categoryLabels';
import { formatReadingDate } from '$lib/domain/dateFormat';
import {
	formatMoney,
	formatMoneyWithoutSymbol,
	money,
	type Denomination,
	type FormatMoneyOptions
} from '$lib/domain/money';
import { PERIOD_FLOOR } from '$lib/domain/periodPresets';
import { listFilterTexts } from '$lib/export/listFilters';
import { displayAccountName } from '$lib/server/accounts/projection';
import { convertRows, type Coverage } from '$lib/server/money/conversion';
import { totalsCurrency } from '$lib/server/money/totalsCurrency';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { charactersOf } from '$lib/server/pdf/faces';
import { printable } from '$lib/server/pdf/printable';
import { pdfReport, type PdfCell, type PdfTable } from '$lib/server/pdf/report';
import { readPdfStyles } from '$lib/server/pdf/style';
import { oneAtATime } from '$lib/server/pdf/turns';
import { anonymizeDetailText } from '$lib/server/transactions/anonymize';
import { exportLinesOf } from '$lib/server/transactions/exportLines';
import type { TransactionRowForMapping } from '$lib/server/transactions/nature';
import type { ListFilters } from '$lib/server/transactions/scope';
import { sumFilteredTotals } from '$lib/server/transactions/totals';
import type { ExportWriter } from './formats';
import { EXPORT_LINE_SELECT, readExportRows } from './rows';

/**
 * 3 seconds of drawing, 5 when every label takes five lines, and 300 MB of heap (#1722 has the
 * figures): why there is a bound, and why one file is drawn at a time.
 */
export const PDF_MAX_LINES = 10_000;

/** For printing and sending: the totals of the screen, where they went, then the lines. */
export const writePdf: ExportWriter['write'] = async (userId, scope) => {
	// Before the read where the database can count: past the bound in transactions is past it in lines,
	// but for a category filter that also matches a split whose parts are elsewhere.
	if (scope.kind === 'sql') refusePast(await prisma.transaction.count({ where: scope.where }));
	return oneAtATime(userId, async () => {
		const [{ natures, transactions }, accounts, tag, currency, { look }] = await Promise.all([
			readExportRows(userId, scope, EXPORT_LINE_SELECT),
			prisma.account.findMany({
				where: { userId },
				select: { id: true, name: true, nameKey: true, source: true, institution: true }
			}),
			scope.filters.tagId
				? prisma.tag.findFirst({
						where: { id: scope.filters.tagId, userId },
						select: { name: true }
					})
				: null,
			totalsCurrency(userId),
			readPdfStyles({ userId })
		]);
		const locale = getLocale();
		const { filters } = scope;
		const categoryKey = filters.category ? computeNameKey(filters.category) : null;
		const linesOf = (row: TransactionRowForMapping) => exportLinesOf(row, natures, categoryKey);

		const lines = transactions.flatMap((row) => linesOf(row).map((line) => ({ row, ...line })));
		refusePast(lines.length);

		const accountNames = new Map(accounts.map((one) => [one.id, displayAccountName(one)]));
		const used = new Set(transactions.map(({ accountId }) => accountId));
		const [only] = used.size === 1 ? used : [];
		const showAccounts = used.size > 1 && look.accounts;
		// The band's own function, over the rows as the band converts them (`+page.server.ts`).
		const { rows: converted, coverage } = await convertRows(userId, transactions, currency);
		const totals = sumFilteredTotals(converted, currency, filters.category || undefined);
		const characters = charactersOf(look, 'text');
		const amount = (minorUnits: number, unit: Denomination = currency) =>
			amountText(minorUnits, unit, characters, { locale, signDisplay: 'exceptZero' });

		const body = await pdfReport({
			title: look.title || m.nav_transactions(),
			locale,
			look,
			footer: [
				look.footer || 'BudgetPilot',
				look.date && formatReadingDate(new Date().toISOString().slice(0, 10), locale)
			]
				.filter(Boolean)
				.join(' · '),
			summary: summaryOf(filters, transactions, {
				account: accountNames.get(only ?? filters.accountId),
				tag: tag?.name
			}),
			figures: look.totals
				? [
						{ label: m.transactions_totals_expense_label(), value: amount(-totals.expenseCents) },
						{
							label: m.transactions_totals_income_label(),
							value: amount(totals.incomeCents),
							tone: 'income'
						}
					]
				: [],
			notes: transactions.length === 0 ? [m.export_empty()] : coverageNotes(coverage),
			missingGlyphs: m.export_pdf_missing_characters(),
			tables: [
				...(look.categories ? categoryTable(converted.flatMap(linesOf), amount, look.bars) : []),
				...lineTable()
			]
		});
		return { body, transactions: transactions.length };

		function lineTable(): PdfTable[] {
			if (lines.length === 0) return [];
			const day = new Intl.DateTimeFormat(locale, {
				day: '2-digit',
				month: '2-digit',
				year: 'numeric',
				timeZone: 'UTC'
			});
			const count = transactions.length;
			return [
				{
					title:
						count === 1
							? m.reports_top_categories_count_one({ count })
							: m.reports_top_categories_count_many({ count: count.toLocaleString(locale) }),
					columns: [
						{ header: m.imports_table_date(), share: 13 },
						{ header: m.transactions_table_label(), share: showAccounts ? 34 : 46 },
						{ header: m.transactions_table_category(), share: showAccounts ? 21 : 26 },
						...(showAccounts ? [{ header: m.transactions_account_label(), share: 18 }] : []),
						{ header: m.transactions_table_amount(), share: 19, align: 'right' }
					],
					rows: lines.map(({ row, allocation, amountCents, index, count: parts }) => [
						day.format(row.date),
						// A file made to be sent masks what the detail panel masks.
						anonymizeDetailText(row.label, Infinity),
						categoryDisplayName(allocation.category, locale) +
							(parts > 1 ? ` (${index + 1}/${parts})` : ''),
						...(showAccounts ? [accountNames.get(row.accountId) ?? ''] : []),
						{
							text: amount(amountCents, row),
							tone: allocation.kind === 'income' ? 'income' : undefined
						}
					])
				}
			];
		}
	});
};

/**
 * Where the totals went, each column adding up to its total. Transfers the member linked or marked
 * have a row of their own: the band counts them, the reports do not, so the paper shows how much
 * they are (`countedInIncomeAndExpense` is the reports' rule).
 */
function categoryTable(
	lines: ReturnType<typeof exportLinesOf>,
	amount: (minorUnits: number) => string,
	bars: boolean
): PdfTable[] {
	const counted = new Set(countedInIncomeAndExpense(lines.map(({ allocation }) => allocation)));
	interface Row {
		name: string;
		transfer: boolean;
		expense: number;
		income: number;
	}
	const rows = new Map<string | null, Row>();
	for (const { allocation } of lines) {
		const transfer = !counted.has(allocation);
		const key = transfer ? null : computeNameKey(allocation.category);
		const row = rows.get(key) ?? {
			name: transfer ? m.export_pdf_transfers() : categoryDisplayName(allocation.category),
			transfer,
			expense: 0,
			income: 0
		};
		row[allocation.kind] += Math.abs(allocation.amountCents);
		rows.set(key, row);
	}
	// One category would only repeat the totals above it.
	if (rows.size < 2) return [];
	// Of the largest category, not of the total: the small ones stay readable.
	const most = Math.max(1, ...[...rows.values()].map(({ expense }) => expense));
	const figure = (minorUnits: number, tone?: 'income'): PdfCell =>
		minorUnits === 0 ? '' : { text: amount(minorUnits), tone };
	return [
		{
			title: m.export_pdf_by_category(),
			columns: [
				{ header: m.transactions_table_category(), share: 6, names: true, bars },
				{ header: m.transactions_totals_expense_label(), share: 2, align: 'right' },
				{ header: m.transactions_totals_income_label(), share: 2, align: 'right' }
			],
			rows: [...rows.values()]
				.sort(
					(a, b) =>
						Number(a.transfer) - Number(b.transfer) ||
						b.expense - a.expense ||
						b.income - a.income ||
						a.name.localeCompare(b.name)
				)
				.map(({ name, expense, income, transfer }) => [
					{ text: name, bar: transfer || !bars ? 0 : expense / most },
					figure(-expense),
					figure(income, 'income')
				])
		}
	];
}

/** What the file holds, in the words of the export dialog, and the days it covers when it has any. */
function summaryOf(
	filters: ListFilters,
	transactions: readonly { date: Date }[],
	names: { account?: string; tag?: string }
): string {
	const days = transactions.map(({ date }) => date.toISOString().slice(0, 10));
	const todayIso = new Date().toISOString().slice(0, 10);
	const from = filters.fromParam === PERIOD_FLOOR ? '' : filters.fromParam;
	return listFilterTexts(
		{
			q: filters.query,
			qMode: filters.qMode,
			type: filters.type,
			category: filters.category,
			// The list is newest first, so an open side is the first or the last day there is.
			from: from || (days.at(-1) ?? ''),
			to: filters.toParam || (days[0] ?? ''),
			importBatchId: filters.importBatchId,
			ids: filters.ids ? 'ids' : '',
			split: filters.split
		},
		{
			todayIso,
			invalidPeriod: false,
			category: filters.category && categoryDisplayName(filters.category),
			// A filter whose account or tag is gone matched nothing, and still has to be said.
			account: names.account ?? (filters.accountId && '?'),
			tag: names.tag ?? (filters.tagId && '?')
		}
	).join(' · ');
}

function coverageNotes({ converted, leftOut }: Coverage): string[] {
	const words = (of: Coverage['converted']) => ({
		count: of.count,
		currencies: of.currencies.join(', ')
	});
	return [
		converted.count === 1 && m.converted_currency_notice_one(words(converted)),
		converted.count > 1 && m.converted_currency_notice_many(words(converted)),
		leftOut.count === 1 && m.left_out_currency_notice_one(words(leftOut)),
		leftOut.count > 1 && m.left_out_currency_notice_many(words(leftOut))
	].filter((note) => note !== false);
}

/** With the code where the font has no drawing for the symbol (« ₺ »): an amount never shows « ? ». */
function amountText(
	minorUnits: number,
	unit: Denomination,
	characters: ReadonlySet<number>,
	options: FormatMoneyOptions
): string {
	const value = money(minorUnits, unit.currency, unit.exponent);
	const text = formatMoney(value, options);
	return printable(text, characters).whole
		? text
		: `${formatMoneyWithoutSymbol(value, options)} ${unit.currency}`;
}

function refusePast(lines: number): void {
	if (lines > PDF_MAX_LINES)
		error(413, m.export_error_pdf_too_many({ max: PDF_MAX_LINES.toLocaleString(getLocale()) }));
}
