import type { LoanTerms } from '$lib/domain/loan';
import { estimatedBalance } from '$lib/domain/loanTracking';
import type { NetWorthAccountType } from '$lib/domain/netWorth';
import { isLoan, type Repayment } from '$lib/domain/payoffPlan';
import type { prisma } from '$lib/server/db';

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/** What a balance carries (#191): all three for a loan, no due date for a plan, or none. */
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

export function repaymentOf(row: LoanColumns): Repayment | null {
	if (!row.loanPaymentCents || row.loanRatePpm === null) return null;
	const plan = { paymentCents: row.loanPaymentCents, ratePpm: row.loanRatePpm };
	return row.loanFirstDueDate ? { ...plan, firstDueDate: row.loanFirstDueDate } : plan;
}

/** The terms that lower the balance: a plan does not. */
export function loanOf(row: LoanColumns): LoanTerms | null {
	const repayment = repaymentOf(row);
	return repayment && isLoan(repayment) ? repayment : null;
}

export function repaymentColumns(repayment: Repayment | null): LoanColumns {
	return {
		loanPaymentCents: repayment?.paymentCents ?? null,
		loanRatePpm: repayment?.ratePpm ?? null,
		loanFirstDueDate: repayment && isLoan(repayment) ? repayment.firstDueDate : null
	};
}

/** The balance an account stands on, in the order the curve and the headline share. */
export async function newestBalance(tx: Tx, userId: string, accountId: string) {
	const row = await tx.netWorthSnapshot.findFirst({
		where: { userId, accountId },
		orderBy: [{ capturedAt: 'desc' }, { id: 'desc' }],
		select: { id: true, type: true, balanceCents: true, capturedAt: true, ...LOAN_COLUMNS }
	});
	return row && { ...row, loan: loanOf(row), repayment: repaymentOf(row) };
}

/**
 * What a balance entered for `at` goes on with: the repayment before it, else the loan first after.
 * Not the plan first after: it starts from its own balance, and an older one would move its start.
 */
export async function repaymentAround(
	tx: Tx,
	userId: string,
	accountId: string,
	type: NetWorthAccountType,
	at: Date
): Promise<Repayment | null> {
	const before = await tx.netWorthSnapshot.findFirst({
		where: { userId, accountId, capturedAt: { lte: at } },
		orderBy: [{ capturedAt: 'desc' }, { id: 'desc' }],
		select: { type: true, ...LOAN_COLUMNS }
	});
	if (before) return before.type === type ? repaymentOf(before) : null;
	const after = await tx.netWorthSnapshot.findFirst({
		where: { userId, accountId },
		orderBy: [{ capturedAt: 'asc' }, { id: 'asc' }],
		select: { type: true, ...LOAN_COLUMNS }
	});
	return after?.type === type ? loanOf(after) : null;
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
