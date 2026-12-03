import { error } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import type {
	FlowCadence,
	FlowDirection,
	ForecastInputTransaction,
	RecurringFlow
} from '$lib/domain/forecast';
import { parseManualAmountCents } from '$lib/domain/money';
import {
	MAX_SCHEDULED_TRANSACTIONS,
	withDeclaredFlows,
	type DeclaredSchedule
} from '$lib/domain/scheduledTransactions';

export { MAX_SCHEDULED_TRANSACTIONS };
import { isStorableIsoDate } from '$lib/domain/transaction';
import { prisma } from '$lib/server/db';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { inTotalsCurrency, totalsCurrency } from '$lib/server/money/totalsCurrency';
import { normalizeId } from '$lib/server/transactions/where';

/**
 * The one writer of `ScheduledTransaction` outside the restore (#189), and the one reader every
 * surface goes through. What a declaration does is `domain/scheduledTransactions.ts`.
 */

export const MAX_SCHEDULED_LABEL_CHARS = 120;

const DIRECTIONS: readonly FlowDirection[] = ['expense', 'income'];
export const SCHEDULE_CADENCES: readonly FlowCadence[] = [
	'monthly',
	'weekly',
	'biweekly',
	'quarterly',
	'yearly'
];

export interface ScheduledTransactionInput {
	label: string;
	amount: string;
	direction: string;
	cadence: string;
	firstDate: string;
}

export interface ScheduledTransactionView {
	id: string;
	label: string;
	direction: FlowDirection;
	amountCents: number;
	cadence: FlowCadence;
	firstDate: string;
}

const isDirection = (value: string): value is FlowDirection =>
	(DIRECTIONS as readonly string[]).includes(value);
const isCadence = (value: string): value is FlowCadence =>
	(SCHEDULE_CADENCES as readonly string[]).includes(value);

export async function createScheduledTransaction(
	userId: string,
	input: ScheduledTransactionInput
): Promise<void> {
	const label = input.label.trim().replace(/\s+/g, ' ');
	if (!label || label.length > MAX_SCHEDULED_LABEL_CHARS || /[<>\p{Cc}]/u.test(label)) {
		throw error(400, m.scheduled_error_label());
	}
	if (!isDirection(input.direction) || !isCadence(input.cadence)) {
		throw error(400, m.scheduled_error_choice());
	}
	const denomination = await totalsCurrency(userId);
	const amountCents = parseManualAmountCents(input.amount, denomination);
	if (amountCents === null || amountCents <= 0) throw error(400, m.scheduled_error_amount());
	if (!isStorableIsoDate(input.firstDate)) throw error(400, m.scheduled_error_date());

	const count = await prisma.scheduledTransaction.count({ where: { userId } });
	if (count >= MAX_SCHEDULED_TRANSACTIONS) {
		throw error(400, m.scheduled_error_limit({ max: MAX_SCHEDULED_TRANSACTIONS }));
	}

	await prisma.scheduledTransaction.create({
		data: {
			userId,
			label,
			direction: input.direction,
			amountCents,
			currency: denomination.currency,
			exponent: denomination.exponent,
			cadence: input.cadence,
			firstDate: new Date(`${input.firstDate}T00:00:00.000Z`)
		}
	});
}

export async function deleteScheduledTransaction(userId: string, rawId: string): Promise<void> {
	const id = normalizeId(rawId);
	// Owner in the same clause as the id: another member's id deletes nothing and reads not found.
	const deleted = id
		? await prisma.scheduledTransaction.deleteMany({ where: { id, userId } })
		: null;
	if (!deleted?.count) {
		logReferenceRefused(userId, 'scheduled_transaction');
		throw error(404, m.scheduled_error_not_found());
	}
}

/**
 * The member's declarations in the totals currency, oldest first: the order decides which of two
 * same-amount schedules links a payment, so it is fixed. One in another currency is left out, as
 * every other row a total reads (#313).
 */
export async function listScheduledTransactions(
	userId: string
): Promise<(ScheduledTransactionView & { createdDate: string })[]> {
	const currency = await totalsCurrency(userId);
	const rows = await prisma.scheduledTransaction.findMany({
		where: { userId, ...inTotalsCurrency(currency) },
		orderBy: [{ createdAt: 'asc' }, { id: 'asc' }]
	});
	return rows.flatMap((row) =>
		// A restored or hand-edited row outside the closed lists is skipped, never guessed at.
		isDirection(row.direction) && isCadence(row.cadence)
			? [
					{
						id: row.id,
						label: row.label,
						direction: row.direction,
						amountCents: Number(row.amountCents),
						cadence: row.cadence,
						firstDate: row.firstDate.toISOString().slice(0, 10),
						createdDate: row.createdAt.toISOString().slice(0, 10)
					}
				]
			: []
	);
}

/** `withDeclaredFlows` over the member's own declarations: what each surface's flow list is. */
export async function withMemberDeclaredFlows(
	userId: string,
	detected: readonly RecurringFlow[],
	transactions: readonly ForecastInputTransaction[],
	todayIso: string
): Promise<RecurringFlow[]> {
	const schedules: DeclaredSchedule[] = await listScheduledTransactions(userId);
	return withDeclaredFlows(detected, schedules, transactions, todayIso);
}
