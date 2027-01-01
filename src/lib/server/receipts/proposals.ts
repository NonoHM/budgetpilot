import { MAX_PROPOSED } from '$lib/domain/receipts/limits';
import { DEFAULT_DENOMINATION, parseManualAmountCents } from '$lib/domain/money';
import { toIsoOrNull } from '$lib/domain/dateField';
import { applyKindSign } from '$lib/domain/transaction';
import type { Prisma } from '$lib/server/database/types';
import { prisma } from '$lib/server/db';
import { truncateText } from '$lib/server/transactions/anonymize';
import { namedWhenFew } from '$lib/server/transactions/fewMatches';
import { payeeName } from '$lib/server/transactions/payeeName';
import { foldForSearch } from '$lib/server/transactions/searchText';
import { resolveTransactionType } from '$lib/server/transactions/totals';

/**
 * The transactions a waiting receipt may belong to (#1759). Nothing is read from the picture: the day
 * it was added gives the first ones, and what the member reads on it, an amount, a day or a name,
 * finds the others (#1990). The member picks; none is linked here, and two of the same amount are
 * both proposed.
 */

/** With nothing typed, a transaction further than this from the receipt is not worth reading. */
const DAYS_AROUND = 7;
/** Read once per currency exponent, so a text no amount needs is not read at all. */
const MAX_AMOUNT_LENGTH = 40;
const DAY_MS = 24 * 60 * 60 * 1000;

/** `text` as `normalizeSearch` gives it. */
export async function proposeTransactions(userId: string, receiptId: string, text: string) {
	const receipt = await prisma.receipt.findFirst({
		where: { id: receiptId, userId, transactionId: null },
		select: { createdAt: true }
	});
	if (!receipt) return { ok: false, reason: 'gone' } as const;
	// A transaction is dated by its day, at midnight UTC.
	const added = Math.floor(receipt.createdAt.getTime() / DAY_MS) * DAY_MS;
	const found = text === '' ? null : await typedRows(userId, text, receipt.createdAt);
	const read = (date: Prisma.DateTimeFilter, order: 'asc' | 'desc') =>
		prisma.transaction.findMany({
			where: { AND: [{ userId, date }, found ?? {}] },
			orderBy: [{ date: order }, { id: order }],
			take: MAX_PROPOSED,
			select: {
				id: true,
				date: true,
				label: true,
				amountCents: true,
				currency: true,
				exponent: true,
				type: true,
				_count: { select: { receipts: true } }
			}
		});
	const around = DAYS_AROUND * DAY_MS;
	const sides = await Promise.all([
		read({ lte: new Date(added), ...(!found && { gte: new Date(added - around) }) }, 'desc'),
		read({ gt: new Date(added), ...(!found && { lte: new Date(added + around) }) }, 'asc')
	]);
	const daysAway = ({ date }: { date: Date }) => Math.abs(date.getTime() - added);
	const closest = sides
		.flat()
		.sort(
			(a, b) =>
				daysAway(a) - daysAway(b) ||
				// The one with no receipt yet is the likelier, then the later: a bank dates after the shop.
				Number(a._count.receipts > 0) - Number(b._count.receipts > 0) ||
				b.date.getTime() - a.date.getTime()
		)
		.slice(0, MAX_PROPOSED);
	return {
		ok: true,
		// Field by field: a spread of a Prisma row takes a symbol along, which no answer can carry.
		transactions: closest.map(
			({ id, date, label, type, amountCents, currency, exponent, _count }) => ({
				id,
				date: date.toISOString().slice(0, 10),
				label: payeeName(label, truncateText(label, 64)),
				// An imported expense is stored positive.
				amountCents: applyKindSign(amountCents, resolveTransactionType({ amountCents, type })),
				currency,
				exponent,
				hasReceipt: _count.receipts > 0
			})
		)
	} as const;
}

export type ProposedTransaction = Extract<
	Awaited<ReturnType<typeof proposeTransactions>>,
	{ ok: true }
>['transactions'][number];

/**
 * The rows that `text` names: an amount or a day when it reads as one, else a name. An amount never
 * searches the names too: « 55 » is in the card number of many labels, which would hide the exact ones.
 */
async function typedRows(
	userId: string,
	text: string,
	added: Date
): Promise<Prisma.TransactionWhereInput> {
	const days = typedDays(text, added.getUTCFullYear());
	const exact: Prisma.TransactionWhereInput[] = [
		...(text.length > MAX_AMOUNT_LENGTH ? [] : await anySignAndCurrency(userId, text)),
		...(days.length > 0 ? [{ date: { in: days } }] : [])
	];
	const where =
		exact.length > 0
			? { userId, OR: exact }
			: { userId, labelFolded: { contains: foldForSearch(text) } };
	const named = await namedWhenFew(userId, where, await prisma.transaction.count({ where }));
	return named ?? { userId, id: { in: [] } };
}

/**
 * « 14/09/2026 », « 14.9.26 », or « 14/9 » in the years around: the closest one comes first. With no
 * year, « 12.05 » is an amount.
 */
function typedDays(text: string, year: number): Date[] {
	const [, day, month, typed] =
		/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(text) ??
		/^(\d{1,2})\/(\d{1,2})$/.exec(text) ??
		[];
	const years = typed
		? [typed.length === 2 ? `20${typed}` : typed]
		: [year - 1, year, year + 1].map(String);
	const written = day ? years.map((each) => `${day}/${month}/${each}`) : [text];
	return written.flatMap((each) => {
		const iso = toIsoOrNull(each);
		return iso ? [new Date(iso)] : [];
	});
}

/**
 * The amount as each currency of the member stores it: the receipt does not say which account paid.
 * Theirs alone, or « 1,250 » would be read as a dinar's three decimals. Both signs, since a refund has a receipt too. Empty when the text is no amount.
 */
async function anySignAndCurrency(
	userId: string,
	text: string
): Promise<Prisma.TransactionWhereInput[]> {
	const held = await prisma.transaction.groupBy({ by: ['exponent'], where: { userId } });
	const exponents =
		held.length > 0 ? held.map((row) => row.exponent) : [DEFAULT_DENOMINATION.exponent];
	// As a receipt prints it: « 1,234.56 », « 12,50 € ».
	const unsigned = text
		.replace(/^-|[€$£]/g, '')
		.trim()
		.replace(
			/^(\d{1,3}(?:[.,]\d{3})+)([.,]\d{1,2})$/,
			(_, whole, rest) => whole.replace(/[.,]/g, '') + rest
		);
	return exponents.flatMap((exponent) => {
		const cents = parseManualAmountCents(unsigned, { currency: 'XXX', exponent });
		return cents === null ? [] : [{ exponent, amountCents: { in: [cents, -cents] } }];
	});
}
