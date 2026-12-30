import { createHash } from 'node:crypto';
import { error } from '@sveltejs/kit';
import { MAX_MANUAL_AMOUNT_MAJOR, maxMinorUnits } from '$lib/domain/money';
import * as m from '$lib/paraglide/messages';
import { detectionEndExclusive, type FlowDirection } from '$lib/domain/forecast';
import { MAX_SCHEDULED_TRANSACTIONS, scheduledDates } from '$lib/domain/scheduledTransactions';
import {
	findYearlyPayments,
	monthlySetAsideCents,
	YEARLY_LOOKBACK_MONTHS,
	type YearlyPayment
} from '$lib/domain/yearlyPayments';
import type { TransactionSource } from '$lib/domain/transaction';
import { logSensitiveDelete } from '$lib/server/logging/data';
import { withConcurrentWriteRetry } from '$lib/server/database/upsert';
import { lockMember } from '$lib/server/database/lockMember';
import { prisma } from '$lib/server/db';
import { convertRows } from '$lib/server/money/conversion';
import { totalsCurrency } from '$lib/server/money/totalsCurrency';
import { anonymizeMerchant } from '$lib/server/reports/monthly';
import { excludeStreamsWithin, readStreamActions } from '$lib/server/upcoming-bills/service';
import { listScheduledTransactions, storeScheduleWithin } from './service';

/** Yearly payments (#1807): what `domain/yearlyPayments.ts` finds in the member's rows, and their answer. */

/** The newest rows read. */
const MAX_YEARLY_ROWS = 20_000;

export interface YearlyPaymentsView {
	proposals: Pick<YearlyPayment, 'key' | 'label' | 'amountCents' | 'nextDate'>[];
	/** The yearly expenses already declared, soonest first. */
	planned: { id: string; label: string; amountCents: number; nextDate: string }[];
	/** What `planned` costs a month. */
	setAsideCents: number;
}

/** A proposal, and the id its declaration takes. */
type Proposal = YearlyPayment & { declarationId: string };

async function findProposals(userId: string, now: Date): Promise<Proposal[]> {
	const todayIso = now.toISOString().slice(0, 10);
	const base = await totalsCurrency(userId);
	const [read, schedules, actions] = await Promise.all([
		prisma.transaction.findMany({
			where: {
				userId,
				date: {
					gte: new Date(
						Date.UTC(
							now.getUTCFullYear(),
							now.getUTCMonth() - YEARLY_LOOKBACK_MONTHS,
							now.getUTCDate()
						)
					),
					lt: detectionEndExclusive(todayIso)
				},
				// Money moved between the member's own accounts is not spent.
				transferPairId: null,
				OR: [{ natureManual: null }, { natureManual: { not: 'transfer' } }]
			},
			orderBy: [{ date: 'desc' }, { id: 'desc' }],
			take: MAX_YEARLY_ROWS,
			select: {
				id: true,
				date: true,
				label: true,
				amountCents: true,
				currency: true,
				exponent: true,
				type: true,
				source: true
			}
		}),
		listScheduledTransactions(userId),
		readStreamActions(userId)
	]);
	const { rows } = await convertRows(userId, read, base);
	const declared = new Set(schedules.map((schedule) => schedule.id));
	return findYearlyPayments({
		transactions: rows.map((row) => ({
			id: row.id,
			date: row.date.toISOString().slice(0, 10),
			label: row.label,
			amountCents: row.amountCents,
			category: '',
			type: row.type as FlowDirection | undefined,
			source: row.source as TransactionSource
		})),
		schedules,
		actions,
		todayIso,
		maxAmountCents: maxMinorUnits(MAX_MANUAL_AMOUNT_MAJOR, base),
		displayName: anonymizeMerchant
	})
		.map((found) => ({ ...found, declarationId: declarationId(userId, found, base.currency) }))
		.filter((found) => !declared.has(found.declarationId)); // Confirmed, then renamed or changed.
}

export async function loadYearlyPayments(userId: string): Promise<YearlyPaymentsView> {
	const now = new Date();
	const todayIso = now.toISOString().slice(0, 10);
	const [proposals, schedules] = await Promise.all([
		findProposals(userId, now),
		listScheduledTransactions(userId)
	]);
	const aYearAhead = new Date(now.getTime() + 366 * 86_400_000).toISOString().slice(0, 10);
	return {
		proposals: proposals.map(({ key, label, amountCents, nextDate }) => ({
			key,
			label,
			amountCents,
			nextDate
		})),
		planned: schedules
			.filter((schedule) => schedule.cadence === 'yearly' && schedule.direction === 'expense')
			.map((schedule) => ({
				id: schedule.id,
				label: schedule.label,
				amountCents: schedule.amountCents,
				nextDate:
					scheduledDates(schedule, aYearAhead, todayIso).find((date) => date >= todayIso) ??
					schedule.firstDate
			}))
			.sort((a, b) => a.nextDate.localeCompare(b.nextDate)),
		setAsideCents: monthlySetAsideCents(schedules)
	};
}

/**
 * The same payment confirmed twice gets the same id, whatever was imported in between, so the
 * primary key refuses the second. Per currency: a declaration in another one counts nowhere, so the
 * payment is proposed again after the member changed theirs.
 */
function declarationId(userId: string, proposal: YearlyPayment, currency: string): string {
	const identity = [userId, currency, proposal.key].join('\n');
	return `y${createHash('sha256').update(identity).digest('hex').slice(0, 31)}`;
}

/**
 * Declares the proposals kept and refuses the others shown, all or none. The names posted only
 * select among the member's own proposals, found again here: one already answered in another tab is
 * skipped.
 */
export async function answerYearlyPayments(
	userId: string,
	{ shown, kept }: { shown: readonly string[]; kept: readonly string[] }
): Promise<{ added: number; refused: number }> {
	const base = await totalsCurrency(userId);
	const [inShown, inKept] = [new Set(shown), new Set(kept)];
	const answered = (await findProposals(userId, new Date())).filter((p) => inShown.has(p.key));
	const keep = answered.filter((proposal) => inKept.has(proposal.key));
	const leave = answered.filter((proposal) => !inKept.has(proposal.key));

	const { added, refused } = await withConcurrentWriteRetry(() =>
		prisma.$transaction(async (tx) => {
			await lockMember(tx, userId);
			let added = 0;
			for (const proposal of keep) {
				const id = proposal.declarationId;
				const same = await tx.scheduledTransaction.findFirst({
					where: { id, userId },
					select: { id: true }
				});
				if (same) continue;
				const stored = await storeScheduleWithin(
					tx,
					{
						id,
						userId,
						label: proposal.label,
						direction: 'expense',
						amountCents: proposal.amountCents,
						currency: base.currency,
						exponent: base.exponent,
						cadence: 'yearly',
						// The last payment, not the next: it links, so the row has its category at once.
						firstDate: new Date(`${proposal.lastDate}T00:00:00.000Z`)
					},
					MAX_SCHEDULED_TRANSACTIONS
				);
				if (stored === 'too-many') {
					throw error(400, m.scheduled_error_limit({ max: MAX_SCHEDULED_TRANSACTIONS }));
				}
				if (stored === null) added += 1;
			}
			const refused = await excludeStreamsWithin(
				tx,
				userId,
				leave.map(({ bankLabel, occurrenceIds }) => ({
					direction: 'expense',
					label: bankLabel,
					occurrenceIds
				}))
			);
			if (refused === 'too-many') throw error(400, m.upcoming_bills_error_action_limit());
			return { added, refused };
		})
	);
	if (refused.pruned > 0) logSensitiveDelete(userId, refused.pruned, 'prune_bill_actions');
	return { added, refused: refused.stored };
}
