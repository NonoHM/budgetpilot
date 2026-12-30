import { addCalendarMonths, wholeDaysBetween, type ForecastInputTransaction } from './forecast';
import { normalizeRecurringLabel, normalizeStoredRecurringLabel } from './recurrence';
import {
	declaresYearlyPayment,
	MAX_LINK_DAYS,
	MAX_SCHEDULED_LABEL_CHARS,
	MAX_SCHEDULED_TRANSACTIONS,
	normalizeScheduleLabel,
	scheduleLabelNames,
	wordsInclude,
	type DeclaredSchedule
} from './scheduledTransactions';
import { getTransactionKind, isAdjustment } from './transaction';
import { actionMatchesFlow, type StreamActionInput } from './upcomingBills';

/**
 * Payments made once a year, to propose to the member (#1807). The 12-month detection sees them
 * twice at most and never confirms them. Nothing here reaches a figure: a proposal the member
 * accepts becomes a declared payment (`scheduledTransactions.ts`), which already does.
 *
 * Two payments a year apart are a weak sign, so the whole name has to agree: EVERY payment under it
 * is a year from the one before. A shop paid at any other date is not proposed.
 */
export interface YearlyPayment {
	/** The bank label, normalised: what the member's answer names. */
	key: string;
	/** The name it is declared under. It always finds the payment it comes from. */
	label: string;
	/** The latest payment's own label. */
	bankLabel: string;
	/** Magnitude of the latest payment. */
	amountCents: number;
	lastDate: string;
	nextDate: string;
	/** Date ascending. */
	occurrenceIds: string[];
}

/** Three payments, the oldest a little early. */
export const YEARLY_LOOKBACK_MONTHS = 37;
const MIN_HISTORY_MONTHS = 13;
/** Insurance rises by a few percent a year; past this it is another purchase. */
const MAX_AMOUNT_RATIO = 1.15;
/** What `scheduleLabelNames` needs to recognise a name at all. */
const MIN_NAME_CHARS = 3;

const magnitude = (row: ForecastInputTransaction) => Math.abs(row.amountCents);
const yearAfter = (iso: string) => addCalendarMonths(iso, 12, Number(iso.slice(8, 10)));

function isAYearApart(before: ForecastInputTransaction, after: ForecastInputTransaction): boolean {
	const [low, high] = [magnitude(before), magnitude(after)].sort((a, b) => a - b);
	return (
		Math.abs(wholeDaysBetween(yearAfter(before.date), after.date)) <= MAX_LINK_DAYS &&
		low > 0 &&
		high <= low * MAX_AMOUNT_RATIO
	);
}

/**
 * The name to declare a payment under: the longest end of the one shown that still finds the bank's
 * label (« Prlv Assurauto » is « prlv sepa assurauto » there, so « Assurauto »), else the bank's own
 * words.
 */
export function yearlyScheduleLabel(bankLabel: string, displayName: string): string {
	const shown = displayName.split(' ');
	for (let from = 0; from < shown.length; from++) {
		const end = shown.slice(from).join(' ');
		if (scheduleLabelNames(end, bankLabel)) return end;
	}
	const words = normalizeRecurringLabel(bankLabel);
	const cut = words.slice(0, MAX_SCHEDULED_LABEL_CHARS + 1);
	const whole =
		words.length <= MAX_SCHEDULED_LABEL_CHARS
			? words
			: cut.slice(0, Math.max(cut.lastIndexOf(' '), 0));
	return whole.charAt(0).toUpperCase() + whole.slice(1);
}

export function findYearlyPayments({
	transactions,
	schedules,
	actions,
	todayIso,
	maxAmountCents,
	displayName
}: {
	transactions: readonly ForecastInputTransaction[];
	schedules: readonly DeclaredSchedule[];
	actions: readonly StreamActionInput[];
	todayIso: string;
	/** The most a declaration can hold. */
	maxAmountCents: number;
	displayName: (bankLabel: string) => string;
}): YearlyPayment[] {
	const historyStart = addCalendarMonths(
		todayIso,
		-MIN_HISTORY_MONTHS,
		Number(todayIso.slice(8, 10))
	);
	if (!transactions.some((row) => row.date <= historyStart)) return [];

	const byName = new Map<string, ForecastInputTransaction[]>();
	for (const row of transactions) {
		if (row.date > todayIso || isAdjustment(row) || getTransactionKind(row) !== 'expense') continue;
		const key = normalizeRecurringLabel(row.label);
		if (key.length < MIN_NAME_CHARS) continue;
		const rows = byName.get(key);
		if (rows) rows.push(row);
		else byName.set(key, [row]);
	}

	const refused = actions.filter((action) => action.kind === 'exclude');
	const names = [...byName.keys()];
	return (
		[...byName]
			.flatMap(([key, unsorted]) => {
				if (unsorted.length < 2) return [];
				const rows = [...unsorted].sort((a, b) => a.date.localeCompare(b.date));
				const last = rows[rows.length - 1];
				const nextDate = yearAfter(last.date);
				// Past its date, a declaration starts at the next one: the payment expected now would be lost.
				return nextDate >= todayIso && rows.every((row, i) => !i || isAYearApart(rows[i - 1], row))
					? [{ key, rows, last, nextDate }]
					: [];
			})
			.sort((a, b) => a.nextDate.localeCompare(b.nextDate) || a.key.localeCompare(b.key))
			// As many as can be declared. It also bounds the comparisons below, each over every name.
			.slice(0, MAX_SCHEDULED_TRANSACTIONS)
			.flatMap(({ key, rows, last, nextDate }) => {
				const payment = { label: last.label, amountCents: magnitude(last), date: last.date };
				const occurrenceIds = rows.map((row) => row.id);
				const flow = { direction: 'expense' as const, label: last.label, occurrenceIds };
				const label = yearlyScheduleLabel(last.label, displayName(last.label));
				const words = normalizeRecurringLabel(label);
				// Neither form would store it (only a restored row gets here).
				return normalizeScheduleLabel(label) !== label ||
					payment.amountCents > maxAmountCents ||
					!normalizeStoredRecurringLabel(last.label) ||
					schedules.some((schedule) => declaresYearlyPayment(schedule, payment)) ||
					refused.some((action) => actionMatchesFlow(action, flow)) ||
					// Declared, this name would take another payment's rows as its own.
					names.some((name) => name !== key && wordsInclude(words, name))
					? []
					: [
							{
								key,
								label,
								bankLabel: last.label,
								amountCents: payment.amountCents,
								lastDate: last.date,
								nextDate,
								occurrenceIds
							}
						];
			})
	);
}

/** What the member's yearly expenses cost a month, rounded up so twelve months cover them. */
export function monthlySetAsideCents(schedules: readonly DeclaredSchedule[]): number {
	return Math.ceil(
		schedules
			.filter((schedule) => schedule.cadence === 'yearly' && schedule.direction === 'expense')
			.reduce((sum, schedule) => sum + schedule.amountCents, 0) / 12
	);
}
