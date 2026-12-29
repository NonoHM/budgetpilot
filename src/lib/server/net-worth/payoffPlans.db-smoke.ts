import { beforeEach, describe, expect, it } from 'vitest';
import { env } from '$env/dynamic/private';
import { prisma } from '$lib/server/db';
import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { planStanding, type PlanEntry } from '$lib/domain/payoffPlan';
import { buildBackupExport } from '$lib/server/backup/export';
import { restoreBackup } from '$lib/server/backup/import';
import { parseBackupExport } from '$lib/server/backup/schema';
import {
	createNetWorthAccount,
	linkBankAccountToNetWorth,
	readNetWorthAccounts,
	readNetWorthSeries,
	recordSyncedBalance,
	updateNetWorthAccount
} from './service';

/**
 * A plan for a card or an overdraft (#191) never moves a balance. It starts on the day it is made,
 * goes on with each balance after it, and only a new plan or giving it up changes that start.
 */

if (!process.env.DATABASE_URL) {
	throw new Error('Set DATABASE_URL to a throwaway database: this suite writes to it.');
}
if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('DATABASE_URL points at dev.db. Point it at a throwaway database instead.');
}

// A refused reference is logged under a hash of the member's id.
env.RATE_LIMIT_HASH_SECRET = 'a9'.repeat(32);

const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString().slice(0, 10);
const TODAY = daysAgo(0);
const PLAN: PlanEntry = { fix: 'amount', payment: '140', end: '', rate: '18' };
const STORED = { paymentCents: 14_000, ratePpm: 180_000 };
const CARD = { name: 'Card', type: 'debt' };

let userId: string;

async function member() {
	const { id } = await prisma.user.create({
		data: { email: `plan-${crypto.randomUUID()}@budgetpilot.invalid`, passwordHash: 'not-a-hash' },
		select: { id: true }
	});
	return id;
}
const card = async (over: Partial<Parameters<typeof createNetWorthAccount>[1]> = {}) =>
	(
		await createNetWorthAccount(userId, {
			...CARD,
			balance: '2400',
			asOfDate: daysAgo(90),
			plan: PLAN,
			...over
		})
	).id;
const read = async (id: string, now = new Date()) =>
	(await readNetWorthAccounts(userId, now)).find((account) => account.id === id)!;
const input = (cents: number) => (cents / 100).toFixed(2).replace('.', ',');
const edit = async (
	id: string,
	over: Partial<Parameters<typeof updateNetWorthAccount>[2]> = {}
) => {
	const { name, type, balanceCents } = await read(id);
	const shown = { name, type, balance: input(balanceCents), shownOn: TODAY };
	await updateNetWorthAccount(userId, id, { ...shown, ...over });
};
const amounts = async (id: string) =>
	(
		await prisma.netWorthSnapshot.findMany({
			where: { userId, accountId: id },
			orderBy: [{ capturedAt: 'asc' }, { id: 'asc' }]
		})
	).map((row) => [row.balanceCents, row.loanPaymentCents, row.loanRatePpm, row.loanFirstDueDate]);

beforeEach(async () => {
	userId = await member();
});

describe('a plan on a card', () => {
	it('never moves the balance, in the headline or on the curve', async () => {
		const id = await card();
		const later = new Date(Date.now() + 90 * DAY);
		expect(await read(id, later)).toMatchObject({
			balanceCents: 240_000,
			debt: { terms: null },
			plan: { plan: STORED, start: { owedCents: 240_000, day: daysAgo(90) } }
		});
		const { points } = await readNetWorthSeries(userId, later);
		expect(new Set(points.map((point) => point.totalCents))).toEqual(new Set([-240_000]));
	});

	it('goes on with each new balance, and keeps its start', async () => {
		const id = await card();
		await edit(id, { balance: '2300', asOfDate: daysAgo(40) });
		await edit(id, { balance: '2200' });
		expect((await read(id)).plan).toEqual({
			plan: STORED,
			start: { owedCents: 240_000, day: daysAgo(90) },
			latest: { owedCents: 220_000, day: TODAY }
		});
	});

	it('records nothing when the form is sent as it was shown, twice', async () => {
		const id = await card();
		const before = await amounts(id);
		await edit(id, { plan: { ...PLAN, payment: '140,00', rate: '18,00' } });
		await edit(id, { name: 'Visa' });
		expect(await amounts(id)).toEqual(before);
	});

	it('starts again today when it is changed, once however often it is sent', async () => {
		const id = await card();
		const changed = { plan: { ...PLAN, payment: '200' } };
		await edit(id, changed);
		await edit(id, changed);
		expect(await amounts(id)).toEqual([
			[240_000, 14_000, 180_000, null],
			[240_000, 20_000, 180_000, null]
		]);
		expect((await read(id)).plan?.start.day).toBe(TODAY);
	});

	it('takes a new balance and a new plan together', async () => {
		const id = await card();
		await edit(id, { balance: '2000', plan: { ...PLAN, payment: '200' } });
		expect((await amounts(id)).slice(1)).toEqual([[200_000, 20_000, 180_000, null]]);
	});

	it('works the payment out from an end, so that it is kept the day it is made', async () => {
		const id = await card({ plan: undefined });
		const end = daysAgo(-400);
		await edit(id, { plan: { ...PLAN, fix: 'end', payment: '', end } });
		const standing = planStanding((await read(id)).plan!, TODAY);
		expect(standing).toMatchObject({ status: 'onTrack', end: end.slice(0, 7) });
	});

	it('is given up with an empty amount, from today on', async () => {
		const id = await card();
		await edit(id, { plan: { ...PLAN, payment: '' } });
		expect(await amounts(id)).toEqual([
			[240_000, 14_000, 180_000, null],
			[240_000, null, null, null]
		]);
		expect((await read(id)).plan).toBeNull();
		await edit(id, { balance: '2100' });
		expect((await read(id)).plan).toBeNull();
	});

	it('does not reach a balance filled in from before it', async () => {
		const id = await card();
		await edit(id, { balance: '2600', asOfDate: daysAgo(150) });
		expect((await amounts(id))[0]).toEqual([260_000, null, null, null]);
		expect((await read(id)).plan?.start).toEqual({ owedCents: 240_000, day: daysAgo(90) });
	});

	it('starts from the last word on its first day, so a typing mistake is no money repaid', async () => {
		const id = await card({ balance: '24000', plan: { ...PLAN, payment: '500' } });
		await edit(id, { balance: '2400', asOfDate: daysAgo(90) });
		expect((await read(id)).plan?.start).toEqual({ owedCents: 240_000, day: daysAgo(90) });
	});

	it('takes a new name and balance once the plan no longer repays it', async () => {
		const id = await card();
		await edit(id, { balance: '20000', plan: PLAN });
		await edit(id, { name: 'Old card', plan: PLAN });
		expect(await read(id)).toMatchObject({ name: 'Old card', plan: { plan: STORED } });
		await expect(edit(id, { plan: { ...PLAN, payment: '141' } })).rejects.toMatchObject({
			status: 400
		});
	});

	it('turns into a loan and back, and only the loan lowers the balance', async () => {
		const id = await card();
		const next = daysAgo(-20);
		await edit(id, { loan: { payment: '140', know: 'rate', end: '', rate: '18', next } });
		expect(await read(id)).toMatchObject({ plan: null, debt: { terms: { paymentCents: 14_000 } } });
		const { balanceCents } = await read(id);
		await edit(id, { plan: PLAN });
		expect(await read(id, new Date(Date.now() + 90 * DAY))).toMatchObject({
			balanceCents,
			debt: { terms: null },
			plan: { start: { owedCents: balanceCents, day: TODAY } }
		});
	});

	it('ends when the account is no longer one that owes', async () => {
		const id = await card();
		await edit(id, { type: 'savings', balance: '10' });
		expect((await read(id)).plan).toBeNull();
		expect((await amounts(id)).at(-1)).toEqual([1_000, null, null, null]);
	});

	it.each([
		['an amount that never repays it', { plan: { ...PLAN, payment: '36' } }],
		['an amount that is none', { plan: { ...PLAN, payment: '-1' } }],
		['no rate', { plan: { ...PLAN, rate: '' } }],
		['an end this month', { plan: { ...PLAN, fix: 'end' as const, end: TODAY } }],
		['a balance for a past day with it', { asOfDate: daysAgo(150), plan: PLAN }]
	])('refuses %s, and stores nothing', async (_, over) => {
		const id = await card();
		const before = await amounts(id);
		await expect(edit(id, over)).rejects.toMatchObject({ status: 400 });
		expect(await amounts(id)).toEqual(before);
	});

	it('takes none on an account that owes nothing by nature', async () => {
		const { id } = await createNetWorthAccount(userId, {
			name: 'Savings',
			type: 'savings',
			balance: '100',
			plan: PLAN
		});
		expect(await amounts(id)).toEqual([[10_000, null, null, null]]);
	});

	it('is out of reach of another member', async () => {
		const id = await card();
		const before = await amounts(id);
		const other = await member();
		await expect(
			updateNetWorthAccount(other, id, { ...CARD, balance: '1', plan: { ...PLAN, payment: '1' } })
		).rejects.toMatchObject({ status: 404 });
		expect(await amounts(id)).toEqual(before);
		expect(await readNetWorthAccounts(other)).toEqual([]);
	});
});

describe('a card where nothing was paid', () => {
	it('is late once the same balance is said again for today', async () => {
		const id = await card();
		const same = { balance: '2400' };
		await edit(id, same);
		expect(planStanding((await read(id)).plan!, TODAY)).toMatchObject({ stale: true });
		await edit(id, { ...same, asOfDate: TODAY });
		const standing = planStanding((await read(id)).plan!, TODAY);
		expect(standing).toMatchObject({ stale: false, status: 'late' });
	});
});

describe('a plan on an overdraft', () => {
	it('is measured on the lowest of the month, not on the day the pay came in', async () => {
		const id = await card({
			type: 'checking',
			balance: '-850',
			asOfDate: daysAgo(20),
			plan: undefined
		});
		await edit(id, { balance: '-100', asOfDate: daysAgo(5) });
		await edit(id, { balance: '-90', plan: { ...PLAN, payment: '100' } });
		expect(await read(id)).toMatchObject({
			balanceCents: -9_000,
			owedCents: 85_000,
			plan: { start: { owedCents: 85_000, day: TODAY }, latest: { owedCents: 85_000 } }
		});
		// The server works the end out from that same figure: 90.00 alone would be repaid in a month.
		await expect(edit(id, { plan: { ...PLAN, payment: '12' } })).rejects.toMatchObject({
			status: 400
		});
	});

	it('tells the form what the month weighs, whatever balance is typed for today', async () => {
		const typed = async (...balances: [string, number][]) => {
			const [[balance, days], ...rest] = balances;
			const id = await card({
				type: 'checking',
				balance,
				asOfDate: daysAgo(days),
				plan: undefined,
				name: `Compte ${crypto.randomUUID()}`
			});
			for (const [next, on] of rest) await edit(id, { balance: next, asOfDate: daysAgo(on) });
			return id;
		};
		const asked = { ...PLAN, payment: '50' };
		for (const [id, low] of [
			[await typed(['-850', 90]), 0],
			[await typed(['-850', 0]), 0],
			[await typed(['-850', 90], ['-300', 10]), 30_000]
		] as const) {
			expect((await read(id)).lowCents).toBe(low);
			await edit(id, { balance: '-100', plan: asked });
			// The form takes the most of the two, and the server has to store that same figure.
			expect((await read(id)).plan!.start.owedCents).toBe(Math.max(10_000, low));
		}
	});
});

describe('a plan on a card whose bank states the balance', () => {
	async function linked(id: string) {
		const connection = await prisma.bankConnection.create({
			data: { userId, provider: 'mock', status: 'active' },
			select: { id: true }
		});
		const { id: accountId } = await prisma.account.create({
			data: {
				...DEFAULT_DENOMINATION,
				userId,
				name: `Card ${crypto.randomUUID()}`,
				source: 'bank_sync',
				bankConnectionId: connection.id
			},
			select: { id: true }
		});
		await linkBankAccountToNetWorth(userId, accountId, id);
		return accountId;
	}

	it('goes on through the link and each sync, whatever sign the bank uses', async () => {
		const id = await card();
		const accountId = await linked(id);
		await recordSyncedBalance(userId, id, -230_000, new Date(), DEFAULT_DENOMINATION);
		expect((await amounts(id)).at(-1)).toEqual([-230_000, 14_000, 180_000, null]);
		const tomorrow = new Date(Date.now() + DAY);
		await prisma.account.update({
			where: { id: accountId },
			data: { syncedBalanceDate: tomorrow }
		});
		expect((await read(id)).plan).toMatchObject({
			start: { owedCents: 240_000, day: daysAgo(90) },
			latest: { owedCents: 230_000, day: tomorrow.toISOString().slice(0, 10) }
		});
	});

	it('still owes what the bank said once the bank is unlinked', async () => {
		const id = await card();
		const accountId = await linked(id);
		await recordSyncedBalance(userId, id, -230_000, new Date(), DEFAULT_DENOMINATION);
		await linkBankAccountToNetWorth(userId, accountId, null);
		expect(await read(id)).toMatchObject({
			synced: false,
			plan: { latest: { owedCents: 230_000 } }
		});
	});

	it('can be made and changed there', async () => {
		const id = await card({ plan: undefined });
		await linked(id);
		await recordSyncedBalance(userId, id, -230_000, new Date(), DEFAULT_DENOMINATION);
		await edit(id, { plan: PLAN });
		expect((await read(id)).plan).toMatchObject({ plan: STORED, start: { owedCents: 230_000 } });
	});
});

describe('a plan, in a backup', () => {
	it('comes back as it was', async () => {
		const id = await card();
		await edit(id, { balance: '2300' });
		const before = (await read(id)).plan;
		const file = JSON.parse(JSON.stringify(await buildBackupExport(userId)));
		userId = await member();
		await restoreBackup(userId, parseBackupExport(file).data!);
		expect((await readNetWorthAccounts(userId))[0].plan).toEqual(before);
	});

	it.each([
		[true, { type: 'checking' }],
		[false, { type: 'savings' }],
		[false, { loanRatePpm: null }],
		[false, { loanPaymentCents: null }]
	])('is accepted: %s, with %j', async (accepted, over) => {
		await card();
		const file = JSON.parse(JSON.stringify(await buildBackupExport(userId)));
		Object.assign(file.netWorthSnapshots[0], over);
		expect(parseBackupExport(file).success).toBe(accepted);
	});
});
