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
	normalizeScheduleLabel,
	withDeclaredFlows,
	type DeclaredSchedule
} from '$lib/domain/scheduledTransactions';

import { isStorableIsoDate, isTooFarAhead, MAX_YEARS_AHEAD } from '$lib/domain/transaction';
import { prisma } from '$lib/server/db';
import type { Prisma } from '$lib/server/database/types';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { inTotalsCurrency, totalsCurrency } from '$lib/server/money/totalsCurrency';
import { normalizeId } from '$lib/server/transactions/where';

/**
 * The one writer of `ScheduledTransaction` outside the restore (#189), and the one reader every
 * surface goes through. What a declaration does is `domain/scheduledTransactions.ts`.
 */

const DIRECTIONS: readonly FlowDirection[] = ['expense', 'income'];
const SCHEDULE_CADENCES: readonly FlowCadence[] = [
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

const isDirection = (value: string): value is FlowDirection =>
	(DIRECTIONS as readonly string[]).includes(value);
const isCadence = (value: string): value is FlowCadence =>
	(SCHEDULE_CADENCES as readonly string[]).includes(value);

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
type Declaration = Prisma.ScheduledTransactionUncheckedCreateInput;

/**
 * The member's stored declaration that `declared` would repeat (#1563), or null. A deleted one is
 * gone, so every stored row is active. The label is compared folded, as names are everywhere, and
 * here rather than in the query because only the label itself is stored.
 */
async function findSameDeclaration(
	tx: Tx,
	{ userId, label, direction, amountCents, currency, cadence, firstDate }: Declaration
): Promise<{ label: string } | null> {
	const rows = await tx.scheduledTransaction.findMany({
		where: { userId, direction, amountCents, currency, cadence, firstDate },
		select: { label: true },
		orderBy: [{ createdAt: 'asc' }, { id: 'asc' }]
	});
	const key = computeNameKey(label);
	return rows.find((row) => computeNameKey(row.label) === key) ?? null;
}

export async function createScheduledTransaction(
	userId: string,
	input: ScheduledTransactionInput
): Promise<void> {
	const label = normalizeScheduleLabel(input.label);
	if (label === null) throw error(400, m.scheduled_error_label());
	if (!isDirection(input.direction) || !isCadence(input.cadence)) {
		throw error(400, m.scheduled_error_choice());
	}
	const denomination = await totalsCurrency(userId);
	const amountCents = parseManualAmountCents(input.amount, denomination);
	if (amountCents === null || amountCents <= 0) throw error(400, m.scheduled_error_amount());
	if (!isStorableIsoDate(input.firstDate)) throw error(400, m.scheduled_error_date());
	if (isTooFarAhead(input.firstDate, 'scheduledFirstDate', new Date())) {
		throw error(
			400,
			m.scheduled_error_date_too_far_ahead({ years: MAX_YEARS_AHEAD.scheduledFirstDate })
		);
	}

	const declared: Declaration = {
		userId,
		label,
		direction: input.direction,
		amountCents,
		currency: denomination.currency,
		exponent: denomination.exponent,
		cadence: input.cadence,
		firstDate: new Date(`${input.firstDate}T00:00:00.000Z`)
	};

	// One transaction for both checks and the write. SQLite runs transactions one at a time, so there
	// this is exact. PostgreSQL and MariaDB do not: two requests that overlap can each read before the
	// other commits, and both are stored (the slack `MAX_IMPORTED_SCHEDULED_TRANSACTIONS` allows for).
	await prisma.$transaction(async (tx) => {
		const same = await findSameDeclaration(tx, declared);
		if (same) throw error(400, m.scheduled_error_duplicate({ label: same.label }));

		const count = await tx.scheduledTransaction.count({ where: { userId } });
		if (count >= MAX_SCHEDULED_TRANSACTIONS) {
			throw error(400, m.scheduled_error_limit({ max: MAX_SCHEDULED_TRANSACTIONS }));
		}
		await tx.scheduledTransaction.create({ data: declared });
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
export async function listScheduledTransactions(userId: string): Promise<DeclaredSchedule[]> {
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
	return withDeclaredFlows(
		detected,
		await listScheduledTransactions(userId),
		transactions,
		todayIso
	);
}
