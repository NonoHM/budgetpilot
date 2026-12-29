import type { LoanTerms } from '$lib/domain/loan';
import { estimatedBalance } from '$lib/domain/loanTracking';
import type { prisma } from '$lib/server/db';

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/** The three columns a balance carries, all set or none (#191). */
interface LoanColumns {
	loanPaymentCents: number | null;
	loanRatePpm: number | null;
	loanFirstDueDate: string | null;
}

export const LOAN_COLUMNS = {
	loanPaymentCents: true,
	loanRatePpm: true,
	loanFirstDueDate: true
} as const;

export function loanOf(row: LoanColumns): LoanTerms | null {
	if (!row.loanPaymentCents || row.loanRatePpm === null || !row.loanFirstDueDate) return null;
	return {
		paymentCents: row.loanPaymentCents,
		ratePpm: row.loanRatePpm,
		firstDueDate: row.loanFirstDueDate
	};
}

export function loanColumns(terms: LoanTerms | null): LoanColumns {
	return {
		loanPaymentCents: terms?.paymentCents ?? null,
		loanRatePpm: terms?.ratePpm ?? null,
		loanFirstDueDate: terms?.firstDueDate ?? null
	};
}

export function sameLoan(a: LoanTerms | null, b: LoanTerms | null): boolean {
	return (
		a?.paymentCents === b?.paymentCents &&
		a?.ratePpm === b?.ratePpm &&
		a?.firstDueDate === b?.firstDueDate
	);
}

/** The balance an account stands on, in the order the curve and the headline share. */
export async function newestBalance(tx: Tx, userId: string, accountId: string) {
	const row = await tx.netWorthSnapshot.findFirst({
		where: { userId, accountId },
		orderBy: [{ capturedAt: 'desc' }, { id: 'desc' }],
		select: { id: true, type: true, balanceCents: true, capturedAt: true, ...LOAN_COLUMNS }
	});
	return row && { ...row, loan: loanOf(row) };
}

/** The terms a balance entered for `at` goes on with: the ones before it, else the first after. */
export async function loanAround(
	tx: Tx,
	userId: string,
	accountId: string,
	at: Date
): Promise<LoanTerms | null> {
	const before = await tx.netWorthSnapshot.findFirst({
		where: { userId, accountId, capturedAt: { lte: at } },
		orderBy: [{ capturedAt: 'desc' }, { id: 'desc' }],
		select: LOAN_COLUMNS
	});
	const row =
		before ??
		(await tx.netWorthSnapshot.findFirst({
			where: { userId, accountId },
			orderBy: [{ capturedAt: 'asc' }, { id: 'asc' }],
			select: LOAN_COLUMNS
		}));
	return row && loanOf(row);
}

/**
 * Nothing is worked out any more, because the member cleared the payment or a bank now states the
 * balance: today's estimate becomes a balance without terms, and what came before stays drawn. For
 * a bank it is written with the link, not at the first sync, which can fail or refuse the bank's
 * currency and would leave the balance going down on payments nobody checked.
 */
export async function stopLoanWithin(
	tx: Tx,
	userId: string,
	accountId: string,
	now: Date
): Promise<void> {
	const newest = await newestBalance(tx, userId, accountId);
	const account = await tx.netWorthAccount.findFirst({
		where: { id: accountId, userId },
		select: { type: true, currency: true, exponent: true }
	});
	if (!newest?.loan || !account) return;
	const balanceCents = estimatedBalance(newest, now);
	const capturedAt = newest.capturedAt > now ? newest.capturedAt : now;
	await tx.netWorthSnapshot.create({
		data: { ...account, userId, accountId, balanceCents, capturedAt }
	});
	await tx.netWorthAccount.updateMany({
		where: { id: accountId, userId },
		data: { balanceCents }
	});
}
