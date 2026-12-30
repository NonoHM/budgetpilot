import { env } from '$env/dynamic/private';
import * as m from '$lib/paraglide/messages';
import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { MAX_SCHEDULED_TRANSACTIONS } from '$lib/domain/scheduledTransactions';
import { afterAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '$lib/server/db';
import { resolveDatabaseProvider } from '$lib/server/database/provider';
import { loadCashFlowForecast } from '$lib/server/forecast';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { loadUpcomingBillsMonth, undoStreamAction } from '$lib/server/upcoming-bills/service';
import { MAX_RECURRING_STREAM_ACTIONS } from '$lib/server/backup/schema';
import { createScheduledTransaction, deleteScheduledTransaction } from './service';
import { answerYearlyPayments, loadYearlyPayments } from './yearly';

/** #1807 on a real engine: what is proposed from stored rows, and what an answer stores. */

if (!process.env.DATABASE_URL) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL (and DATABASE_PROVIDER for a server ' +
			'engine) to a throwaway database explicitly.'
	);
}
if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('DATABASE_URL points at dev.db. Point it at a throwaway database instead.');
}
env.RATE_LIMIT_HASH_SECRET = 'e5'.repeat(32);

const provider = resolveDatabaseProvider(process.env);
const createdUserIds: string[] = [];
const KEY = 'prlv sepa assurauto';

type Row = {
	date: string;
	cents: number;
	label: string;
	currency?: string;
	nature?: 'transfer';
	type?: string;
};

async function member(rows: Row[]) {
	const user = await prisma.user.create({
		data: {
			email: `yearly-smoke-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	});
	createdUserIds.push(user.id);
	const account = await prisma.account.create({
		data: {
			...DEFAULT_DENOMINATION,
			userId: user.id,
			name: 'Main',
			nameKey: computeNameKey('Main')
		},
		select: { id: true }
	});
	const category = await prisma.category.create({
		data: { userId: user.id, name: 'Insurance', nameKey: computeNameKey('Insurance') },
		select: { id: true }
	});
	await prisma.transaction.createMany({
		data: rows.map((row) => ({
			...DEFAULT_DENOMINATION,
			currency: row.currency ?? DEFAULT_DENOMINATION.currency,
			userId: user.id,
			accountId: account.id,
			categoryId: category.id,
			date: new Date(`${row.date}T00:00:00.000Z`),
			label: row.label,
			// As an import stores it: no sign.
			amountCents: row.cents,
			type: row.type ?? 'expense',
			natureManual: row.nature ?? null,
			source: 'csv'
		}))
	});
	return user.id;
}

const INSURANCE: Row[] = [
	{ date: '2024-11-20', cents: 300, label: 'KIOSK' },
	{ date: '2026-01-12', cents: 46_000, label: 'PRLV SEPA ASSURAUTO 2026' },
	{ date: '2025-01-12', cents: 45_000, label: 'PRLV SEPA ASSURAUTO 2025' }
];
const schedules = (userId: string) => prisma.scheduledTransaction.count({ where: { userId } });
const keys = async (userId: string) =>
	(await loadYearlyPayments(userId)).proposals.map((proposal) => proposal.key);
const accept = (userId: string) => answerYearlyPayments(userId, { shown: [KEY], kept: [KEY] });

afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
	await prisma.$disconnect();
});

describe(`yearly payments (${provider})`, () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-12-30T12:00:00.000Z'));
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it('proposes, then counts the confirmed payment once in the bills and the forecast', async () => {
		const owner = await member(INSURANCE);
		expect(await loadYearlyPayments(owner)).toEqual({
			proposals: [{ key: KEY, label: 'Assurauto', amountCents: 46_000, nextDate: '2027-01-12' }],
			planned: [],
			setAsideCents: 0
		});
		expect((await loadUpcomingBillsMonth(owner, '2027-01')).remainingExpenseCents).toBe(0);

		expect(await accept(owner)).toEqual({ added: 1, refused: 0 });

		const after = await loadYearlyPayments(owner);
		expect(after.proposals).toEqual([]);
		expect(after.planned).toMatchObject([
			{ label: 'Assurauto', amountCents: 46_000, nextDate: '2027-01-12' }
		]);
		expect(after.setAsideCents).toBe(3_834);
		expect((await loadUpcomingBillsMonth(owner, '2027-01')).remainingExpenseCents).toBe(46_000);
		const events = (await loadCashFlowForecast(owner, 90)).ledger.days.flatMap((d) => d.events);
		expect(events.map((event) => event.amountCents)).toEqual([-46_000]);
		// Its past payment is linked, so the row keeps its category and its transactions.
		const january = await loadUpcomingBillsMonth(owner, '2026-01');
		expect(january.rows.map((row) => row.status)).toEqual(['settled']);
	});

	it('stores one payment for two confirms, one after the other or at once', async () => {
		const owner = await member(INSURANCE);
		await Promise.all([accept(owner), accept(owner), accept(owner)]);
		expect(await schedules(owner)).toBe(1);
		expect(await accept(owner)).toEqual({ added: 0, refused: 0 });
		expect(await schedules(owner)).toBe(1);
	});

	it('stores one refusal for two sent at once, so one restore brings it back', async () => {
		const owner = await member(INSURANCE);
		const refuse = () => answerYearlyPayments(owner, { shown: [KEY], kept: [] });
		await Promise.all([refuse(), refuse(), refuse()]);
		expect(await prisma.recurringStreamAction.count({ where: { userId: owner } })).toBe(1);
	});

	it('counts one confirmed on its due day, and proposes none past it', async () => {
		const owner = await member(INSURANCE);
		vi.setSystemTime(new Date('2027-01-13T12:00:00.000Z'));
		expect(await keys(owner)).toEqual([]);
		vi.setSystemTime(new Date('2027-01-12T12:00:00.000Z'));
		await accept(owner);
		expect((await loadUpcomingBillsMonth(owner, '2027-01')).remainingExpenseCents).toBe(46_000);
	});

	it('does not propose a refused payment again, until the refusal is undone', async () => {
		const owner = await member(INSURANCE);
		const answer = { shown: [KEY], kept: [] };
		expect(await answerYearlyPayments(owner, answer)).toEqual({ added: 0, refused: 1 });
		expect(await answerYearlyPayments(owner, answer)).toEqual({ added: 0, refused: 0 });
		expect(await keys(owner)).toEqual([]);
		expect(await schedules(owner)).toBe(0);

		const [stream] = (await loadUpcomingBillsMonth(owner, '2026-12')).excludedStreams;
		await undoStreamAction(owner, stream.actionId);
		expect(await keys(owner)).toEqual([KEY]);
	});

	it('leaves alone a proposal the page did not show', async () => {
		const owner = await member([
			...INSURANCE,
			{ date: '2025-03-01', cents: 9_000, label: 'CLUB VOILE' },
			{ date: '2026-03-01', cents: 9_000, label: 'CLUB VOILE' }
		]);
		await accept(owner);
		expect(await keys(owner)).toEqual(['club voile']);
	});

	it('stores nothing for a name that is not proposed, or another member’s', async () => {
		const owner = await member(INSURANCE);
		const stranger = await member([INSURANCE[0]]);
		expect(await accept(stranger)).toEqual({ added: 0, refused: 0 });
		expect(await schedules(stranger)).toBe(0);
		expect(await keys(owner)).toEqual([KEY]);
	});

	it('leaves out a transfer', async () => {
		const owner = await member(INSURANCE.map((row) => ({ ...row, nature: 'transfer' as const })));
		expect(await keys(owner)).toEqual([]);
	});

	it('proposes it again once the declared payment is deleted', async () => {
		const owner = await member(INSURANCE);
		await accept(owner);
		const [{ id }] = (await loadYearlyPayments(owner)).planned;
		await deleteScheduledTransaction(owner, id);
		expect(await keys(owner)).toEqual([KEY]);
		expect(await accept(owner)).toEqual({ added: 1, refused: 0 });
	});

	it('does not propose a confirmed payment again once its declaration is renamed', async () => {
		const owner = await member(INSURANCE);
		await accept(owner);
		await prisma.scheduledTransaction.updateMany({
			where: { userId: owner },
			data: { label: 'Car', amountCents: 90_000 }
		});
		expect(await keys(owner)).toEqual([]);
	});

	it('stores all of an answer or none of it', async () => {
		const owner = await member([
			...INSURANCE,
			{ date: '2025-03-01', cents: 9_000, label: 'CLUB VOILE' },
			{ date: '2026-03-01', cents: 9_000, label: 'CLUB VOILE' }
		]);
		await prisma.recurringStreamAction.createMany({
			data: Array.from({ length: MAX_RECURRING_STREAM_ACTIONS }, (_, i) => ({
				userId: owner,
				kind: 'EXCLUDE' as const,
				direction: 'income',
				label: `stream ${i}`,
				normalizedLabel: `other ${i}`,
				anchorTransactionIds: '[]'
			}))
		});
		await expect(
			answerYearlyPayments(owner, { shown: [KEY, 'club voile'], kept: [KEY] })
		).rejects.toMatchObject({
			status: 400,
			body: { message: m.upcoming_bills_error_action_limit() }
		});
		expect(await schedules(owner)).toBe(0);
	});

	it('refuses past the limit and stores none of the answer', async () => {
		const owner = await member(INSURANCE);
		for (let i = 0; i < MAX_SCHEDULED_TRANSACTIONS; i++) {
			await createScheduledTransaction(owner, {
				label: `Bill ${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}x`,
				amount: '1,00',
				direction: 'expense',
				cadence: 'monthly',
				firstDate: '2026-12-08'
			});
		}
		await expect(accept(owner)).rejects.toMatchObject({
			status: 400,
			body: { message: m.scheduled_error_limit({ max: MAX_SCHEDULED_TRANSACTIONS }) }
		});
		expect(await schedules(owner)).toBe(MAX_SCHEDULED_TRANSACTIONS);
	});
});
