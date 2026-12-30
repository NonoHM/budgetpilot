import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '$lib/server/db';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { loadCashFlowForecast } from '$lib/server/forecast';
import { updateNetWorthAccount } from '$lib/server/net-worth/service';
import { requestEvent } from '$lib/testing/requestEvent';
import { load } from '../../../routes/+page.server';
import { balanceBehindSince } from './balanceBehind';

/**
 * #1194, on a real engine: the second year of movements the replay reads, and which movements count
 * against which checking balance. Both are questions the query answers, not the domain.
 */

if (!process.env.DATABASE_URL) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL (and DATABASE_PROVIDER for a ' +
			'server engine) to a throwaway database explicitly.'
	);
}
if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('DATABASE_URL points at dev.db. Point it at a throwaway database instead.');
}

const TODAY = '2026-11-15';
const HORIZON = 15;
const EUR = { currency: 'EUR', exponent: 2 };
const at = (day: string) => new Date(`${day}T00:00:00.000Z`);

const members: string[] = [];
let userId: string;
let categoryId: string;

async function member() {
	const { id } = await prisma.user.create({
		data: {
			email: `range-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	});
	members.push(id);
	const category = await prisma.category.create({
		data: { userId: id, name: 'Home', nameKey: computeNameKey('Home') },
		select: { id: true }
	});
	return { userId: id, categoryId: category.id };
}

/** Its balance said on `day`, as the form writes it: at noon. The row itself is always of today. */
const checking = (day: string) =>
	prisma.netWorthAccount.create({
		data: {
			userId,
			name: `Checking ${crypto.randomUUID()}`,
			type: 'checking',
			balanceCents: 100_000n,
			...EUR,
			snapshots: {
				create: {
					userId,
					type: 'checking',
					balanceCents: 100_000n,
					capturedAt: new Date(`${day}T12:00:00.000Z`),
					...EUR
				}
			}
		},
		select: { id: true }
	});

async function bucket(netWorthAccountId: string | null = null, syncedBalanceDate?: string) {
	const name = `Import ${crypto.randomUUID()}`;
	return prisma.account.create({
		data: {
			userId,
			name,
			nameKey: computeNameKey(name),
			source: 'csv',
			netWorthAccountId,
			syncedBalanceDate: syncedBalanceDate ? at(syncedBalanceDate) : null,
			...EUR
		},
		select: { id: true }
	});
}

const behind = async (owner = userId) => {
	const anchors = await prisma.netWorthAccount.findMany({
		where: { userId: owner, type: 'checking' },
		select: { id: true }
	});
	return balanceBehindSince(
		owner,
		anchors.map((anchor) => anchor.id),
		TODAY
	);
};

const move = (accountId: string, rows: [day: string, label: string, signedCents: number][]) =>
	prisma.transaction.createMany({
		data: rows.map(([day, label, cents]) => ({
			userId,
			accountId,
			categoryId,
			date: at(day),
			label,
			amountCents: BigInt(Math.abs(cents)),
			type: cents > 0 ? 'income' : 'expense',
			source: 'csv',
			...EUR
		}))
	});

beforeAll(() => {
	vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${TODAY}T09:00:00.000Z`) });
});
beforeEach(async () => {
	({ userId, categoryId } = await member());
});
afterAll(async () => {
	vi.useRealTimers();
	await prisma.transaction.deleteMany({ where: { userId: { in: members } } });
	await prisma.user.deleteMany({ where: { id: { in: members } } });
});

describe('#1194: the end of the month as a range', () => {
	/** A salary on the 5th and a rent on the 20th for two years, and one dentist a year ago. */
	async function twoYears() {
		const rows: [string, string, number][] = [['2025-11-25', 'DENTIST', -30_000]];
		for (let back = 0; back <= 25; back++) {
			const month = new Date(Date.UTC(2026, 10 - back, 1)).toISOString().slice(0, 7);
			rows.push([`${month}-05`, 'SALARY ACME', 200_000]);
			if (back > 0) rows.push([`${month}-20`, 'RENT AGENCY', -80_000]);
		}
		await move((await bucket()).id, rows);
	}

	it('replays twelve months, the oldest of them with the year before it', async () => {
		await checking(TODAY);
		await twoYears();
		const { monthEndRange, ledger } = await loadCashFlowForecast(userId, HORIZON, {
			withMonthEndRange: true
		});
		expect(ledger.days.at(-1)?.balanceCents).toBe(20_000);
		// November 2025 is the twelfth month back: without the second year it could not be replayed.
		expect(monthEndRange).toMatchObject({ state: 'range', months: 12 });
		if (monthEndRange?.state !== 'range') return;
		expect([monthEndRange.lowCents.at(-1), monthEndRange.highCents.at(-1)]).toEqual([
			-10_000, 20_000
		]);
	});

	it('reaches the dashboard', async () => {
		await checking(TODAY);
		await twoYears();
		const page = (await load(requestEvent({ locals: { user: { id: userId } } }))) as {
			cashFlowForecast: { monthEndRange: unknown };
		};
		expect(page.cashFlowForecast.monthEndRange).toMatchObject({ state: 'range', months: 12 });
	});

	it('changes no figure of the forecast itself', async () => {
		await checking(TODAY);
		await twoYears();
		const plain = await loadCashFlowForecast(userId, HORIZON);
		const { monthEndRange, ...rest } = await loadCashFlowForecast(userId, HORIZON, {
			withMonthEndRange: true
		});
		expect(monthEndRange).not.toBeNull();
		expect(plain).toEqual({ ...rest, monthEndRange: null });
	});
});

describe('#1194: a checking balance older than the movements', () => {
	it('names the day of the balance once a movement came after it, not on the same day', async () => {
		await checking('2026-11-02');
		const { id } = await bucket();
		await move(id, [['2026-11-02', 'BAKER', -500]]);
		expect(await behind()).toBeNull();
		await move(id, [['2026-11-03', 'BAKER', -500]]);
		expect(await behind()).toBe('2026-11-02');
	});

	it('holds a linked account to its own balance, whatever the others say', async () => {
		const old = await checking('2026-09-01');
		await checking('2026-11-14');
		// An account nobody uses any more keeps an old balance that is still right.
		expect(await behind()).toBeNull();
		await move((await bucket()).id, [['2026-11-10', 'BAKER', -500]]);
		expect(await behind()).toBeNull();
		await move((await bucket(old.id)).id, [['2026-09-05', 'BAKER', -500]]);
		expect(await behind()).toBe('2026-09-01');
	});

	it('takes the date of a bank sync that found the same balance', async () => {
		const synced = await checking('2026-09-01');
		const { id } = await bucket(synced.id, '2026-11-14');
		await move(id, [['2026-11-13', 'BAKER', -500]]);
		expect(await behind()).toBeNull();
	});

	it('leaves out a movement dated after today, a savings account, and another member', async () => {
		await checking('2026-11-02');
		const savings = await prisma.netWorthAccount.create({
			data: { userId, name: 'Savings', type: 'savings', balanceCents: 1n, ...EUR },
			select: { id: true }
		});
		await move((await bucket()).id, [['2026-11-16', 'BAKER', -500]]);
		await move((await bucket(savings.id)).id, [['2026-11-10', 'INTEREST', 500]]);
		expect(await behind()).toBeNull();

		const mine = userId;
		({ userId, categoryId } = await member());
		await checking('2026-10-01');
		await move((await bucket()).id, [['2026-11-10', 'BAKER', -500]]);
		expect(await behind(mine)).toBeNull();
		expect(await behind()).toBe('2026-10-01');

		// Another member's account posted as an anchor is not read.
		const theirs = await prisma.netWorthAccount.findFirstOrThrow({ where: { userId } });
		expect(await balanceBehindSince(mine, [theirs.id], TODAY)).toBeNull();
	});

	it('is not fooled by a rename, nor by a balance added for a past day', async () => {
		const { id } = await checking('2026-09-01');
		await move((await bucket()).id, [['2026-10-10', 'BAKER', -60_000]]);
		await prisma.netWorthAccount.update({ where: { id }, data: { name: 'Renamed' } });
		await prisma.netWorthSnapshot.create({
			data: {
				userId,
				accountId: id,
				type: 'checking',
				balanceCents: 1n,
				capturedAt: at('2026-01-01'),
				...EUR
			}
		});
		expect(await behind()).toBe('2026-09-01');
	});

	it('takes the same balance entered again for today, as the card asks', async () => {
		const { id } = await checking('2026-11-02');
		await move((await bucket()).id, [['2026-11-10', 'BAKER', -500]]);
		const { name } = await prisma.netWorthAccount.findFirstOrThrow({ where: { id, userId } });
		const save = (asOfDate?: string) =>
			updateNetWorthAccount(userId, id, { name, type: 'checking', balance: '1000', asOfDate });
		await save();
		expect(await behind()).toBe('2026-11-02');
		await save(TODAY);
		expect(await behind()).toBeNull();
	});

	it('says nothing with no checking account', async () => {
		await move((await bucket()).id, [['2026-11-10', 'BAKER', -500]]);
		expect(await behind()).toBeNull();
	});
});
