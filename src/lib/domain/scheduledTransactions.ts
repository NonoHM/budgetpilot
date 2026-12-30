import {
	addCalendarMonths,
	epochToIso,
	getCadencePeriodDays,
	getCadenceToleranceDays,
	toEpochDay,
	type FlowCadence,
	type FlowDirection,
	type ForecastInputTransaction,
	type RecurringFlow
} from './forecast';
import { normalizeRecurringLabel } from './recurrence';
import { getTransactionKind, isAdjustment } from './transaction';

/**
 * A recurring commitment the member DECLARED (#189), as opposed to one the detector inferred.
 *
 * It projects and it links; it never creates a transaction. Transactions arrive here by import, and
 * an auto-created row would not share the import's dedupe key, so every period would hold two rows
 * for one payment. YNAB and Lunch Money link the same way; Firefly III auto-creates and says that
 * is for people who do not import.
 */
export interface DeclaredSchedule {
	id: string;
	label: string;
	direction: FlowDirection;
	/** Magnitude, in the member's totals currency. */
	amountCents: number;
	cadence: FlowCadence;
	/** First scheduled date, ISO. */
	firstDate: string;
	/** The day it was declared, ISO: an unlinked date before it is not called overdue. */
	createdDate: string;
}

/** Enough for every bill a household has; refused past it rather than trimmed. */
export const MAX_SCHEDULED_TRANSACTIONS = 100;
/**
 * What a restore accepts: the write path counts then inserts, so two submits at the cap can store
 * one more, and the member's own export must still restore (`MAX_IMPORTED_RECURRING_STREAM_ACTIONS`).
 */
export const MAX_IMPORTED_SCHEDULED_TRANSACTIONS = MAX_SCHEDULED_TRANSACTIONS * 2;
export const MAX_SCHEDULED_LABEL_CHARS = 120;

/**
 * The stored form of a declared label, or null when it is refused: trimmed, inner spaces folded,
 * 1 to 120 characters, no `<`, `>` or control character. The one rule for both writers, the form
 * and the restore, so a reader can show the label as it is.
 */
export function normalizeScheduleLabel(raw: string): string | null {
	const label = raw.trim().replace(/\s+/g, ' ');
	return label && label.length <= MAX_SCHEDULED_LABEL_CHARS && !/[<>\p{Cc}]/u.test(label)
		? label
		: null;
}

/** Actual Budget's "is approximately": within 7.5 % of the declared amount. */
const AMOUNT_TOLERANCE = 0.075;
/** Actual links within 2 days, Lunch Money within 2; card and weekend posting reaches 5. */
export const MAX_LINK_DAYS = 5;
/** Backstop on one walk; `firstStepFrom` already starts it within a year or so of today. */
const MAX_STEPS = 2000;

const isMonthBased = (cadence: FlowCadence) =>
	cadence === 'monthly' || cadence === 'quarterly' || cadence === 'yearly';

/** The schedule's n-th date (0 is `firstDate`; negative steps backwards). */
function nthDate(schedule: Pick<DeclaredSchedule, 'cadence' | 'firstDate'>, n: number): string {
	if (!isMonthBased(schedule.cadence)) {
		return epochToIso(toEpochDay(schedule.firstDate) + n * getCadencePeriodDays(schedule.cadence));
	}
	return addCalendarMonths(
		schedule.firstDate,
		monthsPerStep(schedule.cadence) * n,
		Number(schedule.firstDate.slice(8, 10))
	);
}

const monthsPerStep = (cadence: FlowCadence) =>
	cadence === 'monthly' ? 1 : cadence === 'quarterly' ? 3 : 12;

/** Steps from `firstDate` to `iso`, fractional, counted in calendar months where the cadence is. */
function stepSpan(schedule: Pick<DeclaredSchedule, 'cadence' | 'firstDate'>, iso: string): number {
	if (!isMonthBased(schedule.cadence)) {
		return (
			(toEpochDay(iso) - toEpochDay(schedule.firstDate)) / getCadencePeriodDays(schedule.cadence)
		);
	}
	const months =
		(Number(iso.slice(0, 4)) - Number(schedule.firstDate.slice(0, 4))) * 12 +
		Number(iso.slice(5, 7)) -
		Number(schedule.firstDate.slice(5, 7));
	return months / monthsPerStep(schedule.cadence);
}

/**
 * The last step at or before `fromIso`, or 0. A `firstDate` in the year 1000 is storable, so walking
 * from it would cost tens of thousands of steps per schedule per page load, and hit `MAX_STEPS` long
 * before today.
 */
function firstStepFrom(
	schedule: Pick<DeclaredSchedule, 'cadence' | 'firstDate'>,
	fromIso: string
): number {
	if (fromIso <= schedule.firstDate) return 0;
	// One step of slack: the month count ignores the day, so the floor can land one step late.
	return Math.max(0, Math.floor(stepSpan(schedule, fromIso)) - 1);
}

/** Every scheduled date from `fromIso` (default `firstDate`) up to `toIso`, inclusive. */
export function scheduledDates(
	schedule: Pick<DeclaredSchedule, 'cadence' | 'firstDate'>,
	toIso: string,
	fromIso = schedule.firstDate
): string[] {
	const dates: string[] = [];
	const start = firstStepFrom(schedule, fromIso);
	for (let n = start; n < start + MAX_STEPS; n++) {
		const date = nthDate(schedule, n);
		if (date > toIso) break;
		dates.push(date);
	}
	return dates;
}

function linkWindowDays(cadence: FlowCadence): number {
	return Math.min(getCadenceToleranceDays(cadence), MAX_LINK_DAYS);
}

function amountMatches(declaredCents: number, actualCents: number): boolean {
	return Math.abs(Math.abs(actualCents) - declaredCents) <= declaredCents * AMOUNT_TOLERANCE;
}

/**
 * The declared label, as whole words, inside a bank label: « Netflix » in « PRLV NETFLIX.COM ».
 * Links a payment whatever its amount, so a price rise or a variable bill still settles.
 */
function labelMatches(schedule: Pick<DeclaredSchedule, 'label'>, label: string): boolean {
	return wordsInclude(normalizeRecurringLabel(schedule.label), normalizeRecurringLabel(label));
}

/** Whether declaring `label` would take the payments the bank writes as `bankLabel`. */
export function scheduleLabelNames(label: string, bankLabel: string): boolean {
	return labelMatches({ label }, bankLabel);
}

/** Whether a yearly payment, by its bank label or by its amount and date, is already declared. */
export function declaresYearlyPayment(
	schedule: DeclaredSchedule,
	payment: { label: string; amountCents: number; date: string }
): boolean {
	return (
		schedule.direction === 'expense' &&
		(labelMatches(schedule, payment.label) ||
			(schedule.cadence === 'yearly' &&
				amountMatches(schedule.amountCents, payment.amountCents) &&
				distanceToNearestDate(schedule, payment.date) <= MAX_LINK_DAYS))
	);
}

/** Whole words of `normalized`, both already through `normalizeRecurringLabel`. */
export function wordsInclude(wanted: string, normalized: string): boolean {
	return wanted.length >= 3 && ` ${normalized} `.includes(` ${wanted} `);
}

/** Days from `iso` to the schedule's nearest date, either side, ignoring `firstDate` as a bound. */
function distanceToNearestDate(schedule: DeclaredSchedule, iso: string): number {
	// Calendar months, not 30-day ones: those drift a month off in about eight years.
	const n0 = Math.round(stepSpan(schedule, iso));
	return Math.min(
		...[n0 - 1, n0, n0 + 1].map((n) => Math.abs(toEpochDay(nthDate(schedule, n)) - toEpochDay(iso)))
	);
}

/**
 * The detected flows that are the same money as the declared schedule. By label first; failing
 * that, by amount and dates, but only when exactly one flow fits: two 9.99 subscriptions are not
 * told apart by their amount, so neither goes until a payment links one (shared id).
 */
function sameMoneyFlows(
	schedule: DeclaredSchedule,
	detected: readonly RecurringFlow[]
): RecurringFlow[] {
	const comparable = detected.filter(
		(flow) => flow.direction === schedule.direction && flow.cadence === schedule.cadence
	);
	const byLabel = comparable.filter((flow) => labelMatches(schedule, flow.label));
	if (byLabel.length === 1) return byLabel;
	if (byLabel.length > 1) {
		// « Free » names the mobile line and the box: only the one at the declared amount is this bill.
		const atAmount = byLabel.filter((flow) =>
			amountMatches(schedule.amountCents, flow.averageAmountCents)
		);
		return atAmount.length === 1 ? atAmount : [];
	}
	const byAmount = comparable.filter(
		(flow) =>
			amountMatches(schedule.amountCents, flow.averageAmountCents) &&
			distanceToNearestDate(schedule, flow.lastDate) <= linkWindowDays(schedule.cadence)
	);
	return byAmount.length === 1 ? byAmount : [];
}

interface Candidate {
	transaction: ForecastInputTransaction;
	epoch: number;
	kind: ReturnType<typeof getTransactionKind>;
	normalizedLabel: string;
}

/** Index of the first candidate on or after `epoch`, in a date-ascending list. */
function firstAtOrAfter(sorted: readonly { epoch: number }[], epoch: number): number {
	let low = 0;
	let high = sorted.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if (sorted[middle].epoch < epoch) low = middle + 1;
		else high = middle;
	}
	return low;
}

function toDeclaredFlow(
	schedule: DeclaredSchedule,
	candidates: readonly Candidate[],
	used: Set<string>,
	isForeign: (id: string) => boolean,
	labelOwner: ReadonlyMap<string, string>,
	todayIso: string
): RecurringFlow {
	const window = linkWindowDays(schedule.cadence);
	const period = getCadencePeriodDays(schedule.cadence);
	const todayEpoch = toEpochDay(todayIso);
	const matching = candidates.flatMap((candidate) => {
		if (candidate.kind !== schedule.direction) return [];
		const byLabel = labelOwner.get(candidate.transaction.id) === schedule.id;
		const byAmount =
			amountMatches(schedule.amountCents, candidate.transaction.amountCents) &&
			!isForeign(candidate.transaction.id);
		return byLabel || byAmount ? [{ ...candidate, byLabel }] : [];
	});
	// Only dates a transaction can link to, or that `lastDate` below can pick, are walked: a date
	// before both the earliest candidate and one cycle before `oneCycleAgo` is read by nothing.
	// `candidates` is date-ascending, so the earliest is the first.
	const fromEpoch = Math.min(todayEpoch - 2 * period, (matching[0]?.epoch ?? Infinity) - window);
	const dates = scheduledDates(schedule, epochToIso(todayEpoch + window), epochToIso(fromEpoch));
	const linked: { date: string; transaction: ForecastInputTransaction }[] = [];

	for (const date of dates) {
		const epoch = toEpochDay(date);
		let best: ForecastInputTransaction | null = null;
		let bestScore = Infinity;
		// Only the slice within the window: a broad label matches most of a year's payments.
		for (let i = firstAtOrAfter(matching, epoch - window); i < matching.length; i++) {
			const { transaction, epoch: transactionEpoch, byLabel } = matching[i];
			if (transactionEpoch > epoch + window) break;
			if (used.has(transaction.id)) continue;
			const distance = Math.abs(transactionEpoch - epoch);
			// A label match beats any amount-only match; then the nearest date.
			const score = distance + (byLabel ? 0 : 100);
			if (distance <= window && score < bestScore) {
				best = transaction;
				bestScore = score;
			}
		}
		if (best) {
			used.add(best.id);
			linked.push({ date, transaction: best });
		}
	}

	// Projection emits dates strictly after `lastDate`, and a linked date is already a realized row,
	// so `lastDate` is never before the last linked date (else one payment shows twice). Nothing
	// before the declaration is owed: the member declared from that day. And only the latest missed
	// date reads overdue, as for a detected stream: an older one is not still a bill to pay.
	const oneCycleAgo = epochToIso(todayEpoch - period);
	const lastDate =
		[
			linked.at(-1)?.date,
			dates.filter((date) => date < schedule.createdDate).at(-1),
			dates.filter((date) => date <= oneCycleAgo).at(-1)
		]
			.filter((date) => date !== undefined)
			.sort()
			.at(-1) ?? nthDate(schedule, -1);
	const latest = linked.at(-1)?.transaction;

	return {
		key: `declared:${schedule.id}`,
		label: schedule.label,
		category: latest?.category ?? '',
		nature: latest?.nature,
		direction: schedule.direction,
		cadence: schedule.cadence,
		status: 'confirmed',
		confidence: 'high',
		occurrenceCount: linked.length,
		averageAmountCents: schedule.amountCents,
		minAmountCents: schedule.amountCents,
		maxAmountCents: schedule.amountCents,
		medianIntervalDays: getCadencePeriodDays(schedule.cadence),
		intervalCoefficientOfVariation: 0,
		amountCoefficientOfVariation: 0,
		dayOfMonthConcentration: 1,
		lastDate,
		anchorDayOfMonth: Number(schedule.firstDate.slice(8, 10)),
		occurrenceIds: linked
			.map((link) => link.transaction)
			.sort((left, right) => left.date.localeCompare(right.date))
			.map((transaction) => transaction.id),
		declaredId: schedule.id
	};
}

/**
 * The flow list every surface reads (#189): the member's declared schedules, plus each detected
 * flow that is not the same money. A detected flow goes when it shares a transaction with a declared
 * one, or `sameMoneyFlows` names it; either way a payment counts once.
 */
export function withDeclaredFlows(
	detected: readonly RecurringFlow[],
	schedules: readonly DeclaredSchedule[],
	transactions: readonly ForecastInputTransaction[],
	todayIso: string
): RecurringFlow[] {
	if (schedules.length === 0) return [...detected];
	const used = new Set<string>();
	// Normalised once per call, not once per schedule per date.
	const candidates = transactions
		.filter((transaction) => !isAdjustment(transaction))
		.map((transaction) => ({
			transaction,
			epoch: toEpochDay(transaction.date),
			kind: getTransactionKind(transaction),
			normalizedLabel: normalizeRecurringLabel(transaction.label)
		}))
		.sort((left, right) => left.epoch - right.epoch);
	// A payment whose label names a declaration is that declaration's: no other one takes it by
	// amount, whichever was declared first. Named by two, it is the longer label's: « EDF GAZ » is
	// more precisely this payment than « EDF ».
	const wanted = schedules.map((schedule) => normalizeRecurringLabel(schedule.label));
	const labelOwner = new Map<string, string>();
	// Asked once per label, not once per payment: a year holds few labels and many payments.
	const ownerOf = new Map<string, number>();
	for (const candidate of candidates) {
		let best = ownerOf.get(candidate.normalizedLabel);
		if (best === undefined) {
			let longest = -1;
			wanted.forEach((label, index) => {
				if (
					wordsInclude(label, candidate.normalizedLabel) &&
					(longest < 0 || label.length > wanted[longest].length)
				) {
					longest = index;
				}
			});
			best = longest;
			ownerOf.set(candidate.normalizedLabel, best);
		}
		if (best >= 0) labelOwner.set(candidate.transaction.id, schedules[best].id);
	}
	const named = new Set(labelOwner.keys());
	const streamOf = new Map(
		detected.flatMap((flow) => flow.occurrenceIds.map((id) => [id, flow] as const))
	);
	const replaced = new Set<RecurringFlow>();
	const declared = schedules.map((schedule) => {
		const same = sameMoneyFlows(schedule, detected);
		same.forEach((flow) => replaced.add(flow));
		// A payment of ANOTHER detected stream is that stream's money: an amount near the declared
		// one does not make it this bill's (walk 2026-12-03, a cinema ticket settled a gym fee).
		const isForeign = (id: string) => {
			const stream = streamOf.get(id);
			return named.has(id) || (stream !== undefined && !same.includes(stream));
		};
		return toDeclaredFlow(schedule, candidates, used, isForeign, labelOwner, todayIso);
	});
	const kept = detected.filter(
		(flow) => !replaced.has(flow) && !flow.occurrenceIds.some((id) => used.has(id))
	);
	return [...declared, ...kept];
}
