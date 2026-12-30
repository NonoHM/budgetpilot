import { MAX_PROPOSED } from '$lib/domain/receipts/limits';
import { DEFAULT_DENOMINATION, parseManualAmountCents } from '$lib/domain/money';
import { applyKindSign } from '$lib/domain/transaction';
import type { Prisma } from '$lib/server/database/types';
import { prisma } from '$lib/server/db';
import { truncateText } from '$lib/server/transactions/anonymize';
import { payeeName } from '$lib/server/transactions/payeeName';
import { resolveTransactionType } from '$lib/server/transactions/totals';

/**
 * The transactions a waiting receipt may belong to (#1759). Nothing is read from the picture: the day
 * it was added gives the first ones, and the amount the member reads on it gives the exact ones. The
 * member picks; none is linked here, and two of the same amount are both proposed.
 */

/** With no amount to go by, a transaction further than this from the receipt is not worth reading. */
const DAYS_AROUND = 7;
/** Read once per currency exponent, so a text no amount needs is not read at all. */
const MAX_AMOUNT_LENGTH = 40;
const DAY_MS = 24 * 60 * 60 * 1000;

export async function proposeTransactions(userId: string, receiptId: string, amount: string) {
	if (amount.length > MAX_AMOUNT_LENGTH) return { ok: false, reason: 'amount' } as const;
	const asked = amount.trim();
	const receipt = await prisma.receipt.findFirst({
		where: { id: receiptId, userId, transactionId: null },
		select: { createdAt: true }
	});
	if (!receipt) return { ok: false, reason: 'gone' } as const;
	const amounts = asked === '' ? null : await anySignAndCurrency(userId, asked);
	if (amounts?.length === 0) return { ok: false, reason: 'amount' } as const;

	// A transaction is dated by its day, at midnight UTC.
	const added = Math.floor(receipt.createdAt.getTime() / DAY_MS) * DAY_MS;
	const read = (date: Prisma.DateTimeFilter, order: 'asc' | 'desc') =>
		prisma.transaction.findMany({
			where: { userId, date, ...(amounts && { OR: amounts }) },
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
		read({ lte: new Date(added), ...(!amounts && { gte: new Date(added - around) }) }, 'desc'),
		read({ gt: new Date(added), ...(!amounts && { lte: new Date(added + around) }) }, 'asc')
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
 * The amount as each currency of the member stores it: the receipt does not say which account paid.
 * Theirs alone, or « 1,250 » would be read as a dinar's three decimals and found nowhere, instead of
 * being refused. Both signs, since a refund has a receipt too. Empty when the text is no amount.
 */
async function anySignAndCurrency(
	userId: string,
	text: string
): Promise<Prisma.TransactionWhereInput[]> {
	const held = await prisma.transaction.groupBy({ by: ['exponent'], where: { userId } });
	const exponents =
		held.length > 0 ? held.map((row) => row.exponent) : [DEFAULT_DENOMINATION.exponent];
	const unsigned = text.replace(/^-/, '');
	return exponents.flatMap((exponent) => {
		const cents = parseManualAmountCents(unsigned, { currency: 'XXX', exponent });
		return cents === null ? [] : [{ exponent, amountCents: { in: [cents, -cents] } }];
	});
}
