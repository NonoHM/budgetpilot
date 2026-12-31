import type { RequestEvent } from '@sveltejs/kit';
import { MAX_MEMBER_RATES, parseRate } from '$lib/domain/exchangeRate';
import { getCadencePeriodDays } from '$lib/domain/forecast';
import type { Denomination } from '$lib/domain/money';
import { parseNetWorthBalanceCents } from '$lib/domain/netWorth';
import { MAX_SCHEDULED_TRANSACTIONS } from '$lib/domain/scheduledTransactions';
import { MAX_YEARS_AHEAD } from '$lib/domain/transaction';
import { occurrenceActionWindowDays } from '$lib/domain/upcomingBills';
import { skipAlertsRaisedBy } from '$lib/server/alerts/push';
import { checkAlertSettings, readAlertSettings } from '$lib/server/alerts/settings';
import type { TransactionClient } from '$lib/server/auth';
import type { ApiCaller } from '$lib/server/auth/accessTokens';
import { MAX_RECURRING_STREAM_ACTIONS } from '$lib/server/backup/schema';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { logApiCreate, logSensitiveDelete, logSensitiveUpdate } from '$lib/server/logging/data';
import { readMemberRate, type MemberRateRefusal } from '$lib/server/money/memberRates';
import { totalsCurrency } from '$lib/server/money/totalsCurrency';
import {
	followedAmount,
	followedBalance,
	NOT_REACHED,
	parseTargetDate,
	reachedByDebt
} from '$lib/server/savings-goals/service';
import {
	checkSchedule,
	findSameDeclaration,
	storeScheduleWithin,
	type ScheduledTransactionInput,
	type ScheduleRefusal
} from '$lib/server/scheduled/service';
import { normalizeId } from '$lib/server/transactions/where';
import {
	getOldestNavigableBillsMonth,
	loadUpcomingBillsMonth,
	recordStreamActionWithin
} from '$lib/server/upcoming-bills/service';
import type { ApiAnswer, ApiBody } from './contract';
import { monthOfPaymentId, paymentIds } from './paymentId';
import { ApiRefusal } from './problem';
import { decimal } from './rows';
import { addOnce, writeAsMember } from './writers';

/**
 * Savings goals, planned and recurring payments, alert settings and typed rates through the API
 * (#1801). `writers.ts` says how a write is held.
 *
 * Each has half of the room the member has, or a round number where they have no limit, so a leaked
 * token cannot use up what the page needs.
 */
const API_MAX_GOALS = 500;
const API_MAX_SCHEDULES = MAX_SCHEDULED_TRANSACTIONS / 2;
const API_MAX_DECISIONS = MAX_RECURRING_STREAM_ACTIONS / 2;
const API_MAX_RATES = MAX_MEMBER_RATES / 2;

export async function addGoal(
	caller: ApiCaller,
	body: ApiBody<'/api/v1/goals', 'POST'>,
	event: RequestEvent
): Promise<ApiAnswer<'/api/v1/goals', 'POST'>> {
	const { userId } = caller;
	const request = { route: '/api/v1/goals', operation: 'create_savings_goal', body } as const;
	return addOnce(caller, event, request, async (tx, keyId) => {
		const { currency, exponent } = await totalsCurrency(userId, tx);
		const unit = { currency, exponent };
		const targetAmountCents = targetOf(body.target, unit);
		const { netWorthAccountId = null, currentAmountCents } = body.netWorthAccountId
			? await follow(tx, userId, body.netWorthAccountId, unit)
			: { currentAmountCents: body.current === undefined ? 0 : savedOf(body.current, unit) };
		if ((await tx.savingsGoal.count({ where: { userId } })) >= API_MAX_GOALS) {
			throw new ApiRefusal(409, 'There are too many savings goals, deleted ones included.');
		}
		await tx.savingsGoal.create({
			data: {
				id: keyId,
				userId,
				...unit,
				name: body.name,
				targetAmountCents,
				netWorthAccountId,
				currentAmountCents,
				startingBalanceCents: currentAmountCents,
				targetDate: dayOf(body.targetDate)
			}
		});
		return { keyId };
	});
}

export async function changeGoal(
	caller: ApiCaller,
	body: ApiBody<'/api/v1/goals/[id]', 'PATCH'>,
	event: RequestEvent
): Promise<ApiAnswer<'/api/v1/goals/[id]', 'PATCH'>> {
	const { userId } = caller;
	const id = normalizeId(event.params.id ?? null);

	await writeAsMember(caller, event, async (tx, countWrite) => {
		const goal =
			id &&
			(await tx.savingsGoal.findFirst({
				where: { id, userId, deletedAt: null },
				include: {
					netWorthAccount: {
						select: {
							type: true,
							balanceCents: true,
							currency: true,
							exponent: true,
							deletedAt: true
						}
					}
				}
			}));
		if (!goal) {
			logReferenceRefused(userId, 'savings_goal');
			throw new ApiRefusal(404, 'No such savings goal.');
		}
		await countWrite();

		const { name, target, current, netWorthAccountId, targetDate } = body;
		if (current !== undefined && netWorthAccountId === undefined && goal.netWorthAccountId) {
			throw new ApiRefusal(
				409,
				'current: this goal follows a net worth account. Send `netWorthAccountId: null` with it.'
			);
		}
		// Read and written in the goal's own unit (#1451), whatever the base currency is now.
		await tx.savingsGoal.updateMany({
			where: { id: goal.id, userId, deletedAt: null },
			data: {
				name,
				...(target !== undefined && { targetAmountCents: targetOf(target, goal) }),
				...(targetDate !== undefined && { targetDate: dayOf(targetDate) }),
				...(netWorthAccountId
					? await follow(tx, userId, netWorthAccountId, goal)
					: netWorthAccountId === null && {
							netWorthAccountId,
							// What the goal shows as saved now, which it keeps once it follows nothing.
							currentAmountCents:
								(await followedAmount(tx, userId, goal)) ?? goal.currentAmountCents
						}),
				// The page cannot tell it any more once the goal follows another account, or none.
				...(netWorthAccountId !== undefined &&
					(await reachedByDebt(tx, userId, goal)) &&
					NOT_REACHED),
				...(current !== undefined && { currentAmountCents: savedOf(current, goal) })
			}
		});
	});
	logSensitiveUpdate(userId, 'update_savings_goal', caller.tokenId);
	return { data: { id: id as string } };
}

async function follow(tx: TransactionClient, userId: string, posted: string, unit: Denomination) {
	const netWorthAccountId = normalizeId(posted);
	const balance = netWorthAccountId && (await followedBalance(tx, userId, netWorthAccountId, unit));
	if (netWorthAccountId === '' || balance === null || balance === '') {
		logReferenceRefused(userId, 'net_worth_account');
		throw new ApiRefusal(
			400,
			`netWorthAccountId: none has this id, or a goal in ${unit.currency} cannot follow it.`
		);
	}
	return { netWorthAccountId, currentAmountCents: balance };
}

function targetOf(typed: string, unit: Denomination): number {
	const cents = parseNetWorthBalanceCents(typed, unit, false);
	if (cents === null || cents <= 0) throw badAmount('target', unit);
	return cents;
}

function savedOf(typed: string, unit: Denomination): number {
	const cents = parseNetWorthBalanceCents(typed, unit, false);
	if (cents === null || cents < 0) throw badAmount('current', unit, 'too large');
	return cents;
}

const badAmount = (field: string, { currency }: Denomination, what = 'zero, too large') =>
	new ApiRefusal(400, `${field}: ${what}, or with more decimals than ${currency} has.`);

/** The contract has checked the day. */
const dayOf = (day: string | null | undefined) => parseTargetDate(day ?? undefined) || null;

export async function addSchedule(
	caller: ApiCaller,
	body: ApiBody<'/api/v1/recurring/schedules', 'POST'>,
	event: RequestEvent
): Promise<ApiAnswer<'/api/v1/recurring/schedules', 'POST'>> {
	const { userId } = caller;
	const request = {
		route: '/api/v1/recurring/schedules',
		operation: 'create_scheduled_transaction',
		body
	} as const;
	return addOnce(caller, event, request, async (tx, keyId) => {
		const declared = scheduleOf(
			{ ...body, label: body.name, direction: body.type },
			await totalsCurrency(userId, tx)
		);
		const refused = await storeScheduleWithin(
			tx,
			{ ...declared, id: keyId, userId },
			API_MAX_SCHEDULES
		);
		if (refused === 'too-many') throw new ApiRefusal(409, 'There are too many planned payments.');
		if (refused) throw new ApiRefusal(409, SAME_SCHEDULE);
		return { keyId };
	});
}

const SAME_SCHEDULE = 'Another planned payment is the same in every field.';

export async function changeSchedule(
	caller: ApiCaller,
	body: ApiBody<'/api/v1/recurring/schedules/[id]', 'PATCH'>,
	event: RequestEvent
): Promise<ApiAnswer<'/api/v1/recurring/schedules/[id]', 'PATCH'>> {
	const { userId } = caller;
	const id = normalizeId(event.params.id ?? null);

	await writeAsMember(caller, event, async (tx, countWrite) => {
		const row = id && (await tx.scheduledTransaction.findFirst({ where: { id, userId } }));
		if (!row) {
			logReferenceRefused(userId, 'scheduled_transaction');
			throw new ApiRefusal(404, 'No such planned payment.');
		}
		await countWrite();
		// A new amount is in the base currency; the one it has stays in its own.
		const declared = scheduleOf(
			{
				label: body.name ?? row.label,
				direction: body.type ?? row.direction,
				amount: body.amount ?? decimal(row.amountCents, row),
				cadence: body.cadence ?? row.cadence,
				firstDate: body.firstDate ?? row.firstDate.toISOString().slice(0, 10)
			},
			body.amount === undefined ? row : await totalsCurrency(userId, tx)
		);
		if (await findSameDeclaration(tx, { ...declared, id: row.id, userId })) {
			throw new ApiRefusal(409, SAME_SCHEDULE);
		}
		await tx.scheduledTransaction.updateMany({
			where: { id: row.id, userId },
			data: {
				...declared,
				// New dates are owed from today, as for one deleted and added again: with
				// the first day it was declared, the last of the new dates would read as overdue. The same
				// dates sent again change nothing, or one that is overdue would be forgotten.
				...((declared.cadence !== row.cadence ||
					new Date(declared.firstDate).getTime() !== row.firstDate.getTime()) && {
					createdAt: new Date()
				})
			}
		});
	});
	logSensitiveUpdate(userId, 'update_scheduled_transaction', caller.tokenId);
	return { data: { id: id as string } };
}

function scheduleOf(input: ScheduledTransactionInput, unit: Denomination) {
	const checked = checkSchedule(input, unit, new Date());
	if (!('refused' in checked)) return checked;
	const REFUSED: Record<ScheduleRefusal, ApiRefusal> = {
		label: new ApiRefusal(400, 'name: 1 to 120 characters, with no < or >.'),
		choice: new ApiRefusal(400, 'type, cadence: not one a planned payment takes.'),
		amount: badAmount('amount', unit),
		date: new ApiRefusal(400, 'firstDate: not a day.'),
		'date-too-far-ahead': new ApiRefusal(
			400,
			`firstDate: more than ${MAX_YEARS_AHEAD.scheduledFirstDate} years ahead.`
		)
	};
	throw REFUSED[checked.refused];
}

/**
 * Marks a payment of the month as paid, or ignores it, as the buttons of the page do. Which payment is
 * read from the member's own month, worked out again: the request only names it.
 */
export async function decidePayment(
	caller: ApiCaller,
	{ status }: ApiBody<'/api/v1/recurring/[id]', 'PATCH'>,
	event: RequestEvent
): Promise<ApiAnswer<'/api/v1/recurring/[id]', 'PATCH'>> {
	const { userId } = caller;
	const id = event.params.id ?? '';
	const month = monthOfPaymentId(id);
	const rows =
		month === null || month < getOldestNavigableBillsMonth()
			? []
			: (await loadUpcomingBillsMonth(userId, month)).rows;
	const row = rows[paymentIds(userId, rows).indexOf(id)];
	if (!row) {
		logReferenceRefused(userId, 'bill_action');
		throw new ApiRefusal(404, 'No such payment. GET /api/v1/recurring lists those of a month.');
	}
	const now = row.settledKind === 'manual' ? 'paid' : row.status;
	if (now === status) return { data: { id } };
	if (now !== 'upcoming' && now !== 'overdue') {
		throw new ApiRefusal(
			409,
			now === 'settled'
				? 'status: this payment is among the transactions already.'
				: now === 'paid'
					? 'status: this payment is marked as paid. Mark it as unpaid in the app first.'
					: 'status: this payment is ignored. Bring it back in the app first.'
		);
	}
	const { label, dueDate, anchorTransactionIds, ...stream } = row.actionPayload;
	const anchors = JSON.parse(anchorTransactionIds) as string[];
	if (anchors.length === 0) {
		throw new ApiRefusal(409, 'status: no transaction has ever settled this planned payment.');
	}

	const stored = await writeAsMember(caller, event, async (tx, countWrite) => {
		await countWrite();
		return recordStreamActionWithin(
			tx,
			userId,
			{
				kind: status === 'paid' ? 'paid' : 'ignore',
				direction: stream.direction,
				label,
				dueDate,
				anchorTransactionIds: anchors
			},
			API_MAX_DECISIONS,
			// The one the month was read with, or the next week's payment would be taken for this one.
			occurrenceActionWindowDays({ medianIntervalDays: getCadencePeriodDays(row.cadence) })
		).then((result) => {
			if (result === 'decided') {
				throw new ApiRefusal(409, 'status: this payment has just been decided otherwise.');
			}
			if (result !== 'too-many') return result;
			throw new ApiRefusal(409, 'There are too many payments marked as paid or ignored.');
		});
	});
	logApiCreate(
		userId,
		status === 'paid' ? 'mark_bill_paid' : 'ignore_bill_occurrence',
		caller.tokenId
	);
	if (stored && stored.pruned > 0) logSensitiveDelete(userId, stored.pruned, 'prune_bill_actions');
	return { data: { id } };
}

export async function changeAlertChoices(
	caller: ApiCaller,
	{ currency, unusualSpending, ...body }: ApiBody<'/api/v1/alerts/settings', 'PATCH'>,
	event: RequestEvent
): Promise<ApiAnswer<'/api/v1/alerts/settings', 'PATCH'>> {
	const { userId } = caller;
	const save = () =>
		writeAsMember(caller, event, async (tx, countWrite) => {
			await countWrite();
			const stored = await readAlertSettings(userId, tx);
			const unit = stored.denomination;
			if (currency !== undefined && currency !== unit.currency) {
				throw new ApiRefusal(409, `currency: the amounts of the alerts are in ${unit.currency}.`);
			}
			const kept = (cents: number | null) => (cents === null ? null : decimal(cents, unit));
			const { consentExpiry, weeklyDigest, budgetLimit } = stored;
			const { data, refused } = checkAlertSettings(stored, {
				consentExpiry,
				weeklyDigest,
				budgetLimit,
				largeCharge: kept(stored.largeChargeCents),
				lowBalance: kept(stored.lowBalanceCents),
				...body,
				unusual: unusualSpending,
				currency: unit.currency,
				// `1234.500` is a decimal number in the API, never 1,234,500.
				allowThousandsSeparator: false
			});
			if (refused.length > 0) throw badAmount(refused[0], unit);
			await tx.alertSettings.upsert({
				where: { userId },
				update: data,
				create: { userId, ...data }
			});
		});
	// As on the page: what the choice itself brings up is not sent to the phone at once.
	await skipAlertsRaisedBy(userId, save);
	logSensitiveUpdate(userId, 'update_alert_settings', caller.tokenId);
	return { data: {} };
}

const RATE_REFUSED: Record<Exclude<MemberRateRefusal, 'limit'>, string> = {
	currency: 'currency: an ISO 4217 code in use, not the euro.',
	date: 'from: not a day up to today (UTC).',
	rate: 'rate: above zero, with 9 digits and 6 decimals at most.'
};

export async function addRate(
	caller: ApiCaller,
	body: ApiBody<'/api/v1/exchange-rates', 'POST'>,
	event: RequestEvent
): Promise<ApiAnswer<'/api/v1/exchange-rates', 'POST'>> {
	const { userId } = caller;
	const request = {
		route: '/api/v1/exchange-rates',
		operation: 'create_member_rate',
		body
	} as const;
	return addOnce(caller, event, request, async (tx, keyId) => {
		const read = readMemberRate({ ...body, date: body.from }, new Date());
		if (typeof read === 'string') {
			throw new ApiRefusal(400, RATE_REFUSED[read as keyof typeof RATE_REFUSED]);
		}
		const { currency, date } = read;
		const same = { userId_currency_date: { userId, currency, date } };
		if (await tx.memberRate.findUnique({ where: same, select: { id: true } })) {
			throw new ApiRefusal(
				409,
				'from: there is a rate from this day already. Change it by its id.'
			);
		}
		if ((await tx.memberRate.count({ where: { userId } })) >= API_MAX_RATES) {
			throw new ApiRefusal(409, 'There are too many exchange rates.');
		}
		await tx.memberRate.create({ data: { ...read, id: keyId, userId } });
		return { keyId };
	});
}

export async function changeRate(
	caller: ApiCaller,
	body: ApiBody<'/api/v1/exchange-rates/[id]', 'PATCH'>,
	event: RequestEvent
): Promise<ApiAnswer<'/api/v1/exchange-rates/[id]', 'PATCH'>> {
	const { userId } = caller;
	const id = normalizeId(event.params.id ?? null);

	await writeAsMember(caller, event, async (tx, countWrite) => {
		const row =
			id && (await tx.memberRate.findFirst({ where: { id, userId }, select: { id: true } }));
		if (!row) {
			logReferenceRefused(userId, 'member_rate');
			throw new ApiRefusal(404, 'No such exchange rate.');
		}
		await countWrite();
		const rate = parseRate(body.rate);
		if (!rate) throw new ApiRefusal(400, RATE_REFUSED.rate);
		await tx.memberRate.updateMany({ where: { id: row.id, userId }, data: { rate } });
	});
	logSensitiveUpdate(userId, 'update_member_rate', caller.tokenId);
	return { data: { id: id as string } };
}
