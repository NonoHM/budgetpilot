import { env } from '$env/dynamic/private';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { saveAlertSettings, type AlertSettingsInput } from '$lib/server/alerts/settings';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { resolveCategoryByName } from '$lib/server/categories/resolve';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { prisma } from '$lib/server/db';
import { requestEvent } from '$lib/testing/requestEvent';
import { load as dashboardLoad } from '../../../routes/+page.server';
import { loadTodos } from './todo';

/**
 * The dashboard's to-do list (#1880) on a real engine: whose rows it reads, and which alerts reach
 * it. See vitest.db.config.ts for how to run this.
 */

if (!process.env.DATABASE_URL) {
	throw new Error('This suite writes to a real database. Set DATABASE_URL to a throwaway one.');
}
if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('DATABASE_URL points at dev.db. Point it at a throwaway database instead.');
}

const EUR = { currency: 'EUR', exponent: 2 };
const createdUserIds: string[] = [];
let member: string;
let other: string;

async function makeMember(): Promise<string> {
	const { id } = await prisma.user.create({
		data: {
			email: `todo-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash',
			baseCurrency: 'EUR'
		},
		select: { id: true }
	});
	createdUserIds.push(id);
	return id;
}

const endedAccess = (userId: string, aspspName: string) =>
	prisma.bankConnection.create({
		data: { userId, provider: 'enable-banking', aspspName, status: 'error', consentExpiresAt: null }
	});
const checking = (userId: string, name: string, cents: number) =>
	prisma.netWorthAccount.create({
		data: { userId, name, type: 'checking', balanceCents: BigInt(cents), ...EUR }
	});
const choose = (userId: string, lowBalance: string | null) =>
	saveAlertSettings(userId, {
		consentExpiry: false,
		weeklyDigest: false,
		budgetLimit: false,
		largeCharge: null,
		lowBalance,
		currency: 'EUR'
	});

const linesOf = async (userId: string) =>
	(await loadTodos(userId)).map((todo) =>
		todo.kind === 'consent' ? todo.bank : todo.kind === 'balance' ? todo.account : todo.kind
	);

beforeEach(async () => {
	env.BANK_SYNC_ENABLED = 'true';
	member = await makeMember();
	other = await makeMember();
});

afterAll(async () => {
	delete env.BANK_SYNC_ENABLED;
	await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
});

describe('loadTodos', () => {
	it('is empty for a member with nothing, whatever another member has', async () => {
		await endedAccess(other, 'Their bank');
		await checking(other, 'Theirs', 0);
		await choose(other, '100');
		expect([await linesOf(member), await linesOf(other)]).toEqual([[], ['Their bank', 'Theirs']]);
	});

	it('lists an ended access even with its alert off, and a low balance only once an amount is chosen', async () => {
		await checking(member, 'Main', 5_000);
		await endedAccess(member, 'Bank');
		await choose(member, null);
		const without = await linesOf(member);
		await choose(member, '100');
		expect([without, await linesOf(member)]).toEqual([['Bank'], ['Bank', 'Main']]);
	});

	// The pile the line opens (`?type=classify`) and its count are one set (#1990).
	it('counts what waits in the pile of Transactions, for this member alone', async () => {
		const row = async (userId: string, label: string) => {
			const account = await prisma.account.upsert({
				where: { userId_name_source: { userId, name: 'Main', source: 'csv' } },
				create: { userId, name: 'Main', nameKey: computeNameKey('Main'), source: 'csv', ...EUR },
				update: {},
				select: { id: true }
			});
			const category = await resolveCategoryByName(userId, UNCLASSIFIED_CATEGORY);
			return prisma.transaction.create({
				data: {
					userId,
					accountId: account.id,
					date: new Date(),
					label,
					categoryId: category.id,
					amountCents: -1_000n,
					type: 'expense',
					source: 'csv',
					...EUR
				}
			});
		};
		const classify = async (userId: string) =>
			(await loadTodos(userId)).find(({ kind }) => kind === 'classify');
		await row(member, 'KINO NOVA');
		await row(member, 'PROBE SHOP');
		await row(other, 'THEIRS');
		expect(await classify(member)).toEqual({ kind: 'classify', count: 2 });
		await prisma.transaction.updateMany({
			where: { userId: member },
			data: { manualCategory: 'Food', manualCategoryKey: computeNameKey('Food') }
		});
		expect(await classify(member)).toBeUndefined();
	});

	describe('unusual spending, by the thresholds of the member (#1739)', () => {
		const now = new Date();
		/** 100.00 in each of the three months before, 140.00 this month: +40 %. */
		async function spendMore(userId: string): Promise<void> {
			const account = await prisma.account.create({
				data: { userId, name: 'Main', nameKey: computeNameKey('Main'), source: 'csv', ...EUR },
				select: { id: true }
			});
			const category = await prisma.category.create({
				data: { userId, name: 'Cinema', nameKey: computeNameKey('Cinema') },
				select: { id: true }
			});
			await prisma.transaction.createMany({
				data: [0, 1, 2, 3].map((ago) => ({
					userId,
					accountId: account.id,
					date: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - ago, 1)),
					label: 'KINO NOVA',
					categoryId: category.id,
					amountCents: ago === 0 ? -14_000n : -10_000n,
					type: 'expense',
					source: 'csv',
					...EUR
				}))
			});
		}
		const chooseUnusual = (userId: string, unusual: AlertSettingsInput['unusual']) =>
			saveAlertSettings(userId, {
				consentExpiry: false,
				weeklyDigest: false,
				budgetLimit: false,
				largeCharge: null,
				lowBalance: null,
				unusual,
				currency: 'EUR'
			});
		const isListed = async () => (await linesOf(member)).includes('unusual-spending');

		it('lists +40 % by default, and by the choice of this member alone', async () => {
			await spendMore(member);
			await chooseUnusual(other, null);
			const seen = [await isListed()];
			for (const choice of [
				{ percent: 50, from: '20' },
				{ percent: 20, from: '140' },
				{ percent: 20, from: '140.01' },
				null
			] as const) {
				await chooseUnusual(member, choice);
				seen.push(await isListed());
			}
			expect(seen).toEqual([true, false, true, false, false]);
		});

		it('reads an amount chosen in another currency at today’s rate, and lists nothing without one', async () => {
			await spendMore(member);
			await chooseUnusual(member, { percent: 20, from: '139' });
			const seen = [await isListed()];
			// At 2 for 1 euro, 281 is above this month's 140 euros and 279 below.
			const currency = 'XTS';
			await prisma.alertSettings.update({
				where: { userId: member },
				data: { currency, unusualFromCents: 28_100n }
			});
			seen.push(await isListed());
			await prisma.memberRate.create({
				data: { userId: member, currency, date: new Date(Date.UTC(2026, 0, 1)), rate: '2' }
			});
			seen.push(await isListed());
			await prisma.alertSettings.update({
				where: { userId: member },
				data: { unusualFromCents: 27_900n }
			});
			seen.push(await isListed());
			expect(seen).toEqual([true, false, false, true]);
		});

		// The other amounts keep the currency they were typed in; the default has none to keep.
		it('compares the default amount in the base, whatever the other amounts are in', async () => {
			await spendMore(member);
			await chooseUnusual(member, { percent: 30, from: '20' });
			await prisma.alertSettings.update({
				where: { userId: member },
				data: { currency: 'XTS', largeChargeCents: 50_000n }
			});
			expect(await isListed()).toBe(true);
		});

		it('reads the window of the bills card from the browser', async () => {
			const daysAhead = async (value?: string) => {
				const event = requestEvent({
					locals: { user: { id: member, baseCurrency: 'EUR' } },
					cookies: { get: (name: string) => (name === 'bp-bills' ? value : undefined) }
				});
				const { upcomingBills } = (await dashboardLoad(event)) as {
					upcomingBills: { daysAhead: number };
				};
				return upcomingBills.daysAhead;
			};
			expect([await daysAhead(), await daysAhead('90'), await daysAhead('31')]).toEqual([
				30, 90, 30
			]);
		});
	});
});
