import { describe, expect, it } from 'vitest';
import {
	detectRecurringFlows,
	feedsCashFlowProjection,
	type ForecastInputTransaction
} from './forecast';
import { buildBillOccurrences, computeTotals } from './upcomingBills';
import { scheduledDates, withDeclaredFlows, type DeclaredSchedule } from './scheduledTransactions';

let nextId = 0;
function tx(
	date: string,
	amountCents: number,
	label = 'PRLV SEPA LOYER'
): ForecastInputTransaction {
	nextId += 1;
	return {
		id: `tx-${nextId}`,
		date,
		label,
		amountCents,
		category: 'Logement',
		type: amountCents >= 0 ? 'income' : 'expense'
	};
}

function rent(overrides: Partial<DeclaredSchedule> = {}): DeclaredSchedule {
	return {
		id: 'sched-1',
		label: 'Rent',
		direction: 'expense',
		amountCents: 95_000,
		cadence: 'monthly',
		firstDate: '2026-11-03',
		createdDate: '2026-11-01',
		...overrides
	};
}

function monthRows(
	schedules: DeclaredSchedule[],
	transactions: ForecastInputTransaction[],
	month: string,
	todayIso: string
) {
	const flows = withDeclaredFlows(
		detectRecurringFlows(transactions),
		schedules,
		transactions,
		todayIso
	);
	const [year, monthNumber] = month.split('-').map(Number);
	const next = new Date(Date.UTC(year, monthNumber, 1)).toISOString().slice(0, 10);
	return buildBillOccurrences({
		flows,
		transactions,
		actions: [],
		fromIso: `${month}-01`,
		toIsoExclusive: next,
		todayIso
	});
}

describe('scheduledDates', () => {
	it('clamps the 31st to the last day of a short month and returns to the 31st after', () => {
		const dates = scheduledDates(rent({ firstDate: '2027-01-31' }), '2027-03-31');
		expect(dates).toEqual(['2027-01-31', '2027-02-28', '2027-03-31']);
	});

	it('steps a weekly schedule by seven days', () => {
		const dates = scheduledDates(
			rent({ cadence: 'weekly', firstDate: '2026-12-01' }),
			'2026-12-20'
		);
		expect(dates).toEqual(['2026-12-01', '2026-12-08', '2026-12-15']);
	});
});

describe('withDeclaredFlows', () => {
	// Same day, same amount: only the source says that nobody paid anything.
	it.each([
		['csv', 1],
		['adjustment', 0]
	] as const)('links a %s row to the declared bill %i time', (source, count) => {
		const [flow] = withDeclaredFlows(
			[],
			[rent()],
			[{ ...tx('2026-11-03', -95_000), source }],
			'2026-11-10'
		);
		expect(flow.occurrenceIds).toHaveLength(count);
	});

	it('shows a commitment the day it is declared, counted in the remaining total', () => {
		const rows = monthRows([rent({ firstDate: '2026-12-08' })], [], '2026-12', '2026-12-03');
		expect(rows.map((row) => [row.dateIso, row.status, row.tier])).toEqual([
			['2026-12-08', 'upcoming', 'confirmed']
		]);
		expect(computeTotals(rows).remainingExpenseCents).toBe(95_000);
	});

	it('settles a scheduled date with the imported transaction two days late and 3 % off', () => {
		const imported = tx('2026-12-05', -97_850);
		const rows = monthRows([rent()], [imported], '2026-12', '2026-12-10');
		expect(rows).toHaveLength(1);
		expect(rows[0].status).toBe('settled');
		expect(rows[0].settledTransactionId).toBe(imported.id);
		expect(computeTotals(rows).remainingExpenseCents).toBe(0);
	});

	it('settles a scheduled date with a payment two days early', () => {
		const early = tx('2026-12-01', -95_000);
		const rows = monthRows([rent()], [early], '2026-12', '2026-12-10');
		// A settled row is dated by its payment.
		expect(rows.map((row) => [row.dateIso, row.status, row.settledTransactionId])).toEqual([
			['2026-12-01', 'settled', early.id]
		]);
	});

	it('does not link a transaction 10 % off the declared amount', () => {
		const rows = monthRows([rent()], [tx('2026-12-03', -104_500)], '2026-12', '2026-12-10');
		const rentRows = rows.filter((row) => row.flow.declaredId === 'sched-1');
		expect(rentRows.map((row) => row.status)).toEqual(['overdue']);
	});

	it('does not link a transaction six days off a monthly date', () => {
		const rows = monthRows([rent()], [tx('2026-12-09', -95_000)], '2026-12', '2026-12-10');
		const rentRows = rows.filter((row) => row.flow.declaredId === 'sched-1');
		expect(rentRows.map((row) => row.status)).toEqual(['overdue']);
	});

	it('drops the detected stream built from the same transactions, so rent counts once', () => {
		const history = ['2026-09-03', '2026-10-03', '2026-11-03'].map((date) => tx(date, -95_000));
		const rows = monthRows([rent({ firstDate: '2026-09-03' })], history, '2026-12', '2026-12-01');
		expect(rows).toHaveLength(1);
		expect(computeTotals(rows).remainingExpenseCents).toBe(95_000);
	});

	it('drops a detected stream with the same direction, cadence and amount even with no shared row', () => {
		// Live (not stale) on 2026-12-01, and the schedule starts in January: no row can link.
		const history = ['2026-09-03', '2026-10-03', '2026-11-03'].map((date) => tx(date, -95_000));
		const rows = monthRows([rent({ firstDate: '2027-01-03' })], history, '2027-01', '2026-12-01');
		expect(rows.map((row) => row.flow.declaredId)).toEqual(['sched-1']);
	});

	// Contradiction pass 2026-12-03: a 30-day month estimate drifted off the real month after about
	// eight years, so a lease declared from its start date and the bank's stream both counted.
	it('drops the same-amount stream of a declaration dated from years ago', () => {
		const history = ['2026-09-03', '2026-10-03', '2026-11-03'].map((date) => tx(date, -95_000));
		const rows = monthRows([rent({ firstDate: '2015-01-03' })], history, '2027-01', '2026-12-01');
		expect(rows.map((row) => row.flow.declaredId)).toEqual(['sched-1']);
	});

	// Contradiction pass 2026-12-03: « Free » named two streams and replaced both, so the mobile
	// line counted zero.
	it('keeps a stream the declared label names when its amount is another bill', () => {
		const mobile = ['2026-09-05', '2026-10-05', '2026-11-05'].map((date) =>
			tx(date, -1_999, 'PRLV FREE MOBILE')
		);
		const box = ['2026-09-10', '2026-10-10', '2026-11-10'].map((date) =>
			tx(date, -3_999, 'PRLV FREE TELECOM')
		);
		const rows = monthRows(
			[
				rent({
					label: 'Free',
					amountCents: 3_999,
					firstDate: '2026-09-10',
					createdDate: '2026-09-01'
				})
			],
			[...mobile, ...box],
			'2026-12',
			'2026-12-01'
		);
		expect(computeTotals(rows).remainingExpenseCents).toBe(5_998);
	});

	// Contradiction pass 2026-12-03: « EDF », declared first, took the « EDF GAZ » payment, so the
	// more specific declaration read overdue while paid.
	it('gives a payment named by two declarations to the more specific label', () => {
		const gas = ['2026-10-05', '2026-11-05', '2026-12-05'].map((date) =>
			tx(date, -6_000, 'PRLV EDF GAZ')
		);
		const power = ['2026-10-07', '2026-11-07', '2026-12-07'].map((date) =>
			tx(date, -4_000, 'PRLV EDF ELEC')
		);
		const rows = monthRows(
			[
				rent({
					id: 'edf',
					label: 'EDF',
					amountCents: 4_000,
					firstDate: '2026-10-06',
					createdDate: '2026-10-01'
				}),
				rent({
					id: 'gaz',
					label: 'EDF GAZ',
					amountCents: 6_000,
					firstDate: '2026-10-05',
					createdDate: '2026-10-01'
				})
			],
			[...gas, ...power],
			'2026-12',
			'2026-12-10'
		);
		expect(
			rows.map((row) => [row.flow.declaredId, row.status, row.settledTransactionId]).sort()
		).toEqual([
			['edf', 'settled', power[2].id],
			['gaz', 'settled', gas[2].id]
		]);
	});

	it('keeps a detected stream of another amount', () => {
		const history = ['2026-09-10', '2026-10-10', '2026-11-10'].map((date) =>
			tx(date, -1_299, 'NETFLIX')
		);
		const rows = monthRows([rent({ firstDate: '2026-12-03' })], history, '2026-12', '2026-12-01');
		expect(rows).toHaveLength(2);
	});

	it('keeps projecting a declared flow whose last linked payment is months old', () => {
		const flows = withDeclaredFlows(
			[],
			[rent({ firstDate: '2026-01-03', createdDate: '2026-01-01' })],
			[tx('2026-01-03', -95_000)],
			'2026-12-01'
		);
		expect(feedsCashFlowProjection(flows[0], '2026-12-01')).toBe(true);
	});

	it('does not call a date before the declaration overdue, and does after it', () => {
		const before = monthRows(
			[rent({ firstDate: '2026-11-03', createdDate: '2026-11-20' })],
			[],
			'2026-11',
			'2026-11-25'
		);
		expect(before).toEqual([]);
		const after = monthRows(
			[rent({ firstDate: '2026-11-03', createdDate: '2026-11-01' })],
			[],
			'2026-11',
			'2026-11-25'
		);
		expect(after.map((row) => row.status)).toEqual(['overdue']);
	});

	it('links one transaction to one schedule only', () => {
		const rows = monthRows(
			[rent(), rent({ id: 'sched-2', label: 'Garage' })],
			[tx('2026-12-03', -95_000)],
			'2026-12',
			'2026-12-10'
		);
		expect(rows.map((row) => row.status).sort()).toEqual(['overdue', 'settled']);
	});

	it('shows a linked week once when the week before it was missed', () => {
		const paid = tx('2026-12-08', -5_000, 'CARTE BOULANGERIE');
		const rows = monthRows(
			[
				rent({
					cadence: 'weekly',
					amountCents: 5_000,
					firstDate: '2026-12-01',
					createdDate: '2026-11-30'
				})
			],
			[paid],
			'2026-12',
			'2026-12-10'
		);
		expect(
			rows.filter((row) => row.dateIso === '2026-12-08' || row.settledTransactionId === paid.id)
		).toHaveLength(1);
	});

	it('links a payment by its label whatever the amount, so a price rise still settles', () => {
		const raised = tx('2026-12-04', -1_549, 'PRLV NETFLIX.COM');
		const rows = monthRows(
			[rent({ label: 'Netflix', amountCents: 1_349 })],
			[raised],
			'2026-12',
			'2026-12-10'
		);
		expect(rows.map((row) => row.settledTransactionId)).toEqual([raised.id]);
	});

	it('lets the declaration a payment names take it, even when an older one matches its amount', () => {
		const paid = tx('2026-12-04', -2_999, 'PRLV NETFLIX.COM');
		const rows = monthRows(
			[
				rent({ id: 'gym', label: 'Gym', amountCents: 2_999, firstDate: '2026-12-04' }),
				rent({ id: 'netflix', label: 'Netflix', amountCents: 2_999, firstDate: '2026-12-04' })
			],
			[paid],
			'2026-12',
			'2026-12-10'
		);
		expect(rows.find((row) => row.settledTransactionId === paid.id)?.flow.declaredId).toBe(
			'netflix'
		);
	});

	it('never takes a payment of another detected stream by its amount alone', () => {
		// Walk 2026-12-03: a 12.34 monthly declaration settled with a weekly 12.50 cinema payment two
		// days off, and the cinema stream it belonged to vanished from the month.
		const cinema = ['2026-11-11', '2026-11-18', '2026-11-25', '2026-12-02', '2026-12-09'].map(
			(date) => tx(date, -1_250, 'ODEON CINEMA')
		);
		const rows = monthRows(
			[
				rent({
					label: 'Gym',
					amountCents: 1_234,
					firstDate: '2026-12-07',
					createdDate: '2026-12-03'
				})
			],
			cinema,
			'2026-12',
			'2026-12-10'
		);
		const gym = rows.filter((row) => row.flow.declaredId === 'sched-1');
		expect(gym.map((row) => [row.dateIso, row.status, row.settledTransactionId])).toEqual([
			['2026-12-07', 'overdue', null]
		]);
		expect(rows.filter((row) => row.flow.label === 'ODEON CINEMA').length).toBeGreaterThan(0);
	});

	it('keeps both of two detected streams of the same amount until a payment tells them apart', () => {
		const history = ['2026-09-10', '2026-10-10', '2026-11-10'].flatMap((date) => [
			tx(date, -999, 'SPOTIFY'),
			tx(date, -999, 'DEEZER')
		]);
		const flows = withDeclaredFlows(
			detectRecurringFlows(history),
			[
				rent({
					label: 'Music',
					amountCents: 999,
					firstDate: '2027-01-10',
					createdDate: '2026-12-01'
				})
			],
			history,
			'2026-12-01'
		);
		expect(flows).toHaveLength(3);
	});

	it('is not hidden by an old exclusion on the same label', () => {
		const flows = withDeclaredFlows([], [rent({ firstDate: '2026-12-08' })], [], '2026-12-03');
		const rows = buildBillOccurrences({
			flows,
			transactions: [],
			actions: [
				{
					id: 'action-1',
					kind: 'exclude',
					direction: 'expense',
					normalizedLabel: 'rent',
					anchorTransactionIds: [],
					dueDate: null
				}
			],
			fromIso: '2026-12-01',
			toIsoExclusive: '2027-01-01',
			todayIso: '2026-12-03'
		});
		expect(rows).toHaveLength(1);
	});

	it('settles this week of a schedule declared from the year 1000, stepping only near today', () => {
		// 2026-12-01 is a Tuesday, and so is 1000-01-07 (Julian-free proleptic Gregorian, 7-day steps).
		const paid = tx('2026-12-08', -5_000, 'CARTE BOULANGERIE');
		const rows = monthRows(
			[
				rent({
					cadence: 'weekly',
					amountCents: 5_000,
					firstDate: '1000-01-07',
					createdDate: '2026-11-30'
				})
			],
			[paid],
			'2026-12',
			'2026-12-10'
		);
		expect(rows.find((row) => row.settledTransactionId === paid.id)?.dateIso).toBe('2026-12-08');
	});

	it('calls only the latest missed date overdue, not every month since', () => {
		const rows = monthRows(
			[rent({ firstDate: '2026-06-03', createdDate: '2026-06-01' })],
			[],
			'2026-12',
			'2026-12-10'
		);
		expect(rows.map((row) => [row.dateIso, row.status])).toEqual([['2026-12-03', 'overdue']]);
		const november = monthRows(
			[rent({ firstDate: '2026-06-03', createdDate: '2026-06-01' })],
			[],
			'2026-11',
			'2026-12-10'
		);
		expect(november).toEqual([]);
	});
});
