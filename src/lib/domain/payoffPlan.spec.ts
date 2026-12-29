import { describe, expect, it } from 'vitest';
import { MAX_LOAN_PAYMENTS } from './loan';
import {
	canHoldPlan,
	catchUpCents,
	lowPoint,
	owedCents,
	paymentCentsFor,
	planSchedule,
	planStanding,
	readPlanEntry,
	repaymentKindFor,
	sameRepayment,
	trackedPlan,
	type PlanEntry,
	type PlanPoint
} from './payoffPlan';
import { DEFAULT_DENOMINATION } from './money';

// 1 200.00 owed at 18 %: 1.5 % a month, 18.00 of interest the first month.
const RATE = 180_000;
const START = { owedCents: 120_000, day: '2026-01-10' };
const PLAN = { paymentCents: 11_800, ratePpm: RATE };

describe('planSchedule', () => {
	it('starts the month after the balance, one payment a month, at the end of it', () => {
		const rows = planSchedule(START, PLAN)!;
		expect(rows[0]).toEqual({
			date: '2026-02-28',
			interestCents: 1_800,
			principalCents: 10_000,
			balanceCents: 110_000
		});
		expect(rows[1].date).toBe('2026-03-31');
		expect(rows.at(-1)!.balanceCents).toBe(0);
	});

	it('starts the month after a balance of the last day too', () => {
		expect(planSchedule({ ...START, day: '2026-01-31' }, PLAN)![0].date).toBe('2026-02-28');
	});

	it('is null when the payment only covers the interest', () => {
		expect(planSchedule(START, { ...PLAN, paymentCents: 1_800 })).toBeNull();
	});
});

describe('paymentCentsFor', () => {
	it.each([
		['2026-02', 121_800],
		['2026-07', null],
		['2027-01', null]
	])('finds the smallest payment that ends by %s', (month, exact) => {
		const found = paymentCentsFor(START, RATE, month)!;
		if (exact) expect(found).toBe(exact);
		const end = (paymentCents: number) =>
			planSchedule(START, { paymentCents, ratePpm: RATE })?.at(-1)?.date.slice(0, 7) ?? '9999-99';
		expect(end(found) <= month).toBe(true);
		expect(end(found - 1) > month).toBe(true);
	});

	it.each([Number.MAX_SAFE_INTEGER, 2 ** 52 + 1])('gives up on %i, which no form takes', (owed) => {
		expect(paymentCentsFor({ ...START, owedCents: owed }, 1_000_000, '2026-02')).toBeNull();
	});

	it('is a twelfth without interest', () => {
		expect(paymentCentsFor(START, 0, '2027-01')).toBe(10_000);
	});

	it('has none for the month of the balance or before, nor past the bound', () => {
		expect(paymentCentsFor(START, RATE, '2026-01')).toBeNull();
		expect(paymentCentsFor(START, RATE, '2076-02')).toBeNull();
		expect(MAX_LOAN_PAYMENTS).toBe(600);
	});
});

describe('planStanding', () => {
	const at = (owedCents: number, day: string, today = day) =>
		planStanding({ start: START, latest: { owedCents, day }, plan: PLAN }, today);
	const planned = planSchedule(START, PLAN)!;
	const month = (index: number) => planned.at(index)!.date.slice(0, 7);

	it('is on track the day it starts', () => {
		expect(at(120_000, '2026-01-10')).toMatchObject({
			status: 'onTrack',
			stale: false,
			end: month(-1),
			plannedEnd: month(-1),
			monthsOff: 0
		});
	});

	it('counts a month only once it is over', () => {
		expect(at(120_000, '2026-02-28').status).toBe('onTrack');
		expect(at(120_000, '2026-02-27').status).toBe('onTrack');
		expect(at(120_000, '2026-03-01').status).toBe('late');
	});

	it('is on track with the payment of the month already made, and does not count it twice', () => {
		const early = at(110_000, '2026-02-05');
		expect(early).toMatchObject({ status: 'onTrack', end: month(-1) });
		expect(early.coming[0].date).toBe('2026-03-31');
	});

	it('says how late, and what keeps the end planned', () => {
		const late = at(150_000, '2026-03-01');
		expect(late.status).toBe('late');
		expect(late.end! > month(-1)).toBe(true);
		expect(late.monthsOff).toBeGreaterThan(0);
		const today = { owedCents: 150_000, day: '2026-03-01' };
		const kept = catchUpCents({ start: START, latest: today, plan: PLAN }, late, today)!;
		expect(kept).toBeGreaterThan(PLAN.paymentCents);
		expect(paymentCentsFor({ owedCents: 150_000, day: '2026-03-01' }, RATE, month(-1))).toBe(kept);
	});

	it('says how early', () => {
		const ahead = at(60_000, '2026-03-01');
		expect(ahead.status).toBe('ahead');
		expect(ahead.monthsOff).toBeLessThan(0);
		const today = { owedCents: 60_000, day: '2026-03-01' };
		expect(catchUpCents({ start: START, latest: today, plan: PLAN }, ahead, today)).toBeNull();
	});

	it('does not call early a gap below half a payment, on either side of a month', () => {
		const start = { owedCents: 121_000, day: '2026-01-10' };
		const plan = { paymentCents: 10_000, ratePpm: 0 };
		const stand = (owedCents: number, day: string) =>
			planStanding({ start, latest: { owedCents, day }, plan }, day).status;
		// 1 110 is expected on March 1: the end is a month sooner, for 11 euros.
		expect(stand(109_900, '2026-03-01')).toBe('onTrack');
		expect(stand(99_900, '2026-03-20')).toBe('onTrack');
		expect(stand(90_000, '2026-03-01')).toBe('ahead');
	});

	it('has no end once the payment no longer covers the interest', () => {
		expect(at(900_000, '2026-03-01')).toMatchObject({ status: 'late', end: null, coming: [] });
	});

	it('has nothing to keep once the end planned is behind', () => {
		const over = at(10_000, '2027-06-01');
		expect(over.status).toBe('late');
		const today = { owedCents: 10_000, day: '2027-06-01' };
		expect(catchUpCents({ start: START, latest: today, plan: PLAN }, over, today)).toBeNull();
	});

	it('asks for a balance once a month went by without one', () => {
		expect(at(120_000, '2026-01-10', '2026-02-28').stale).toBe(false);
		expect(at(120_000, '2026-01-10', '2026-03-01').stale).toBe(true);
		expect(at(110_000, '2026-03-01', '2026-03-31').stale).toBe(false);
	});

	it('asks for a balance no sooner when the plan never ends', () => {
		const tracked = { start: START, latest: { owedCents: 900_000, day: '2026-02-28' }, plan: PLAN };
		expect(planStanding(tracked, '2026-03-31')).toMatchObject({ status: 'late', stale: false });
		expect(planStanding(tracked, '2026-04-01').stale).toBe(true);
	});

	it('is repaid at zero or in credit, whatever the day', () => {
		expect(at(0, '2026-02-01', '2026-12-01')).toMatchObject({ status: 'repaid', stale: false });
		expect(at(-500, '2026-02-01').status).toBe('repaid');
	});
});

describe('planStanding, without interest', () => {
	// 1 200.00 at 100.00 a month: twelve whole payments, from February to January.
	const plan = { paymentCents: 10_000, ratePpm: 0 };
	const at = (owedCents: number, day: string, start = START) =>
		planStanding({ start, latest: { owedCents, day }, plan }, day);

	it.each([1, 49_00])('is not late over %i cents, which go with the last payment', (extra) => {
		const standing = at(110_000 + extra, '2026-03-01');
		expect(standing).toMatchObject({ status: 'onTrack', end: '2027-01', plannedEnd: '2027-01' });
		expect(standing.coming.at(-1)).toMatchObject({
			principalCents: 10_000 + extra,
			balanceCents: 0
		});
		expect(standing.coming.reduce((sum, row) => sum + row.principalCents, 0)).toBe(110_000 + extra);
	});

	it('is late by the payments missed, and no more', () => {
		expect(at(120_000, '2026-03-01')).toMatchObject({ status: 'late', monthsOff: 1 });
		expect(at(120_000, '2026-04-01')).toMatchObject({ status: 'late', monthsOff: 2 });
		expect(at(116_000, '2026-03-01')).toMatchObject({ status: 'late', monthsOff: 1 });
	});

	it('never says later for owing less', () => {
		const start = { owedCents: 30_000, day: '2026-01-10' };
		for (const day of ['2026-01-20', '2026-02-05', '2026-02-28', '2026-03-01', '2026-04-02']) {
			let before = Infinity;
			for (let owed = 40_000; owed > 0; owed -= 500) {
				const { monthsOff } = at(owed, day, start);
				expect(monthsOff, `${owed} on ${day}`).toBeLessThanOrEqual(before);
				before = monthsOff;
			}
		}
	});

	it('counts what is paid before the first payment as paid early', () => {
		expect(at(60_000, '2026-01-20')).toMatchObject({ status: 'ahead', end: '2026-07' });
	});

	it('is on track with part of the last payment made', () => {
		const start = { owedCents: 30_000, day: '2026-01-10' };
		expect(at(4_000, '2026-04-02', start)).toMatchObject({ status: 'onTrack', end: '2026-04' });
	});
});

describe('lowPoint', () => {
	const point = (owedCents: number, day: string) => ({ owedCents, day });
	const DAY = '2026-02-02';

	it('is the most owed over the 31 days before', () => {
		const points = [point(80_000, '2026-01-27'), point(-90_000, DAY)];
		expect(lowPoint(points, DAY, false)).toEqual(point(80_000, DAY));
	});

	it.each([
		[true, 80_000],
		[false, 20_000]
	])('counts an older balance still standing then, stated by a bank: %s, as %i', (synced, owed) => {
		const points = [point(90_000, '2025-10-01'), point(80_000, '2025-11-01'), point(20_000, DAY)];
		expect(lowPoint(points, DAY, synced).owedCents).toBe(owed);
	});

	it.each([
		[true, 850_000],
		[false, 85_000]
	])('takes a day typed twice at its last word, a bank at its lowest: %s, %i', (synced, owed) => {
		const points = [point(850_000, '2026-01-27'), point(85_000, '2026-01-27'), point(0, DAY)];
		expect(lowPoint(points, DAY, synced).owedCents).toBe(owed);
	});
});

describe('readPlanEntry', () => {
	const entry = (over: Partial<PlanEntry> = {}): PlanEntry => ({
		fix: 'amount',
		payment: '118',
		end: '',
		rate: '18',
		...over
	});
	const read = (over: Partial<PlanEntry> = {}, owedCents = START.owedCents) =>
		readPlanEntry(entry(over), {
			from: { ...START, owedCents },
			denomination: DEFAULT_DENOMINATION
		});

	it('keeps the amount typed', () => {
		expect(read()).toEqual({ plan: PLAN });
	});

	it('refuses an end already behind, for a balance entered for a past day', () => {
		const asked = { from: START, denomination: DEFAULT_DENOMINATION, today: '2026-06-10' };
		const end = (iso: string) => readPlanEntry(entry({ fix: 'end', payment: '', end: iso }), asked);
		expect(end('2026-06-30')).toEqual({ refused: 'end' });
		expect(end('2026-07-01')).toHaveProperty('plan');
	});

	it('works the amount out from a day of the last month', () => {
		const found = read({ fix: 'end', payment: '', end: '2027-01-15' });
		expect(found).toEqual({
			plan: { paymentCents: paymentCentsFor(START, RATE, '2027-01'), ratePpm: RATE }
		});
	});

	it.each([
		['amount', { payment: '' }],
		['end', { fix: 'end' as const, payment: '', end: '' }]
	])('follows nothing when the %s is left empty', (_, over) => {
		expect(read(over)).toEqual({ plan: null });
	});

	it.each([
		['payment', { payment: '-3' }],
		['payment', { payment: 'abc' }],
		['rate', { rate: '' }],
		['rate', { rate: '101' }],
		['end', { fix: 'end' as const, end: '2026-01-31' }],
		['end', { fix: 'end' as const, end: '2026-02-31' }],
		['end', { fix: 'end' as const, end: '' }],
		['never', { payment: '18' }]
	])('refuses the %s of %o', (refused, over) => {
		expect(read(over)).toEqual({ refused });
	});

	it('keeps the plan stored when it is sent back, even if it no longer repays the debt', () => {
		const kept = { paymentCents: 1_800, ratePpm: RATE };
		const asked = { from: START, denomination: DEFAULT_DENOMINATION, kept };
		expect(readPlanEntry(entry({ payment: '18' }), asked)).toEqual({ plan: kept });
		expect(readPlanEntry(entry({ payment: '17' }), asked)).toEqual({ refused: 'never' });
	});

	it('refuses an end that takes more than a balance can hold', () => {
		const most = 100_000_000_000 * 100;
		expect(read({ fix: 'end', end: '2026-02-28' }, most)).toEqual({ refused: 'end' });
	});

	it('keeps an amount on a debt repaid, and has no end to reach', () => {
		expect(read({}, 0)).toEqual({ plan: PLAN });
		expect(read({ fix: 'end', end: '2027-01-15' }, 0)).toEqual({ refused: 'end' });
	});
});

describe('repaymentKindFor', () => {
	it.each([
		['Carte Visa', 'plan'],
		['Découvert', 'plan'],
		['Crédit renouvelable', 'plan'],
		['Credit card', 'plan'],
		['Prêt immobilier', 'loan'],
		['Discarded loan', 'loan'],
		['', 'loan']
	])('reads « %s » as a %s', (name, kind) => {
		expect(repaymentKindFor(name)).toBe(kind);
	});
});

describe('owedCents', () => {
	it.each([
		['debt', 120_000, 120_000],
		// A bank states the same card with either sign.
		['debt', -120_000, 120_000],
		['checking', -54_000, 54_000],
		['checking', 81_000, -81_000]
	] as const)('of a %s at %i is %i', (type, balance, owed) => {
		expect(owedCents(type, balance)).toBe(owed);
	});

	it('is only asked of a debt or a checking account', () => {
		expect(canHoldPlan('debt') && canHoldPlan('checking')).toBe(true);
		expect(canHoldPlan('savings') || canHoldPlan('real_estate')).toBe(false);
	});
});

describe('trackedPlan', () => {
	const OTHER = { ...PLAN, paymentCents: 20_000 };
	const TYPED = { synced: false, seenOn: null };
	const LOAN = { ...PLAN, firstDueDate: '1900-01-05' };
	const at = (day: string, owed: number, repayment: PlanPoint['repayment'] = PLAN) => ({
		day,
		owedCents: owed,
		repayment
	});

	it('starts at the first balance of the plan followed now', () => {
		const points = [
			at('2026-01-10', 150_000, null),
			at('2026-01-20', 140_000),
			at('2026-02-10', 130_000, OTHER),
			at('2026-03-10', 120_000),
			at('2026-04-10', 110_000)
		];
		expect(trackedPlan(points, 'debt', TYPED)).toEqual({
			plan: PLAN,
			start: { owedCents: 120_000, day: '2026-03-10' },
			latest: { owedCents: 110_000, day: '2026-04-10' }
		});
	});

	it.each([
		['no balance', []],
		['a plan given up', [at('2026-01-10', 120_000), at('2026-02-10', 110_000, null)]],
		['a loan', [at('2026-01-10', 120_000, LOAN)]]
	])('is null with %s', (_, points) => {
		expect(trackedPlan(points, 'debt', TYPED)).toBeNull();
	});

	it('measures an overdraft on its lowest, before the plan began included', () => {
		const points = [
			at('2026-01-27', 85_000, null),
			at('2026-02-02', -64_000),
			at('2026-02-27', 74_500),
			at('2026-03-06', -72_000)
		];
		const tracked = trackedPlan(points, 'checking', TYPED);
		expect(tracked).toMatchObject({
			start: { owedCents: 85_000, day: '2026-02-02' },
			latest: { owedCents: 74_500, day: '2026-03-06' }
		});
	});

	it('takes the day a bank last said the same balance, never an older one', () => {
		const points = [at('2026-01-10', 120_000)];
		expect(trackedPlan(points, 'debt', { synced: true, seenOn: '2026-02-20' })?.latest.day).toBe(
			'2026-02-20'
		);
		expect(trackedPlan(points, 'debt', { synced: true, seenOn: '2026-01-02' })?.latest.day).toBe(
			'2026-01-10'
		);
	});

	it('starts from what was typed last that day', () => {
		const points = [
			at('2026-01-10', 1_200_000),
			at('2026-01-10', 120_000),
			at('2026-02-10', 110_000)
		];
		expect(trackedPlan(points, 'debt', TYPED)?.start.owedCents).toBe(120_000);
	});

	it('starts again from the first debt after it was repaid, or never owed', () => {
		const points = [
			at('2026-01-10', 120_000),
			at('2026-02-10', 0),
			at('2026-03-10', 50_000),
			at('2026-04-10', 40_000)
		];
		expect(trackedPlan(points, 'debt', TYPED)?.start).toEqual({
			owedCents: 50_000,
			day: '2026-03-10'
		});
		expect(trackedPlan(points.slice(0, 2), 'debt', TYPED)?.start.owedCents).toBe(120_000);
	});

	it('is on track after an overdraft typed once a month as planned', () => {
		const points = [at('2026-01-10', 85_000), at('2026-03-05', 73_000)];
		const tracked = trackedPlan(points, 'checking', TYPED)!;
		expect(tracked.latest.owedCents).toBe(73_000);
		expect(planStanding(tracked, '2026-03-05').status).toBe('onTrack');
	});

	it('forgets an old low the bank has not seen again for a month', () => {
		const points = [at('2026-01-05', 85_000, null), at('2026-01-10', 10_000)];
		const bank = { synced: true, seenOn: '2026-03-01' };
		expect(trackedPlan(points, 'checking', bank)?.latest).toEqual({
			owedCents: 10_000,
			day: '2026-03-01'
		});
	});

	it('tells a plan from a loan of the same amount and rate', () => {
		expect(sameRepayment(PLAN, { ...PLAN })).toBe(true);
		expect(sameRepayment(PLAN, LOAN)).toBe(false);
		expect(sameRepayment(PLAN, null)).toBe(false);
		expect(sameRepayment(null, null)).toBe(true);
	});
});
