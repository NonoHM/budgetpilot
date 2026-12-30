import { env } from '$env/dynamic/private';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { buildBackupExport } from '$lib/server/backup/export';
import { restoreBackup } from '$lib/server/backup/import';
import { backupExportSchema } from '$lib/server/backup/schema';
import { prisma } from '$lib/server/db';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { countUnreadAlerts, markAlertsSeen, readInbox, suggestThresholds } from './inbox';
import { readAlertSettings, saveAlertSettings, type AlertSettingsInput } from './settings';

/**
 * The in-app alerts (#1458) on a real engine: which rows raise one, whose they are, and what a
 * posted key may store. `NOW` is a Wednesday, so the digest is of Monday 7 to Sunday 13.
 *
 * See vitest.db.config.ts for how to run this.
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

const NOW = new Date('2026-12-16T12:00:00.000Z');
const EUR = { currency: 'EUR', exponent: 2 };
const USD = { currency: 'USD', exponent: 2 };
const DAY = 86_400_000;

type Member = { id: string; accountId: string; categories: Map<string, string> };
const createdUserIds: string[] = [];
let member: Member;
let other: Member;

async function makeMember(): Promise<Member> {
	const { id } = await prisma.user.create({
		data: {
			email: `alerts-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash',
			baseCurrency: 'EUR'
		},
		select: { id: true }
	});
	createdUserIds.push(id);
	const account = await prisma.account.create({
		data: { userId: id, name: 'Main', nameKey: computeNameKey('Main'), source: 'csv', ...EUR },
		select: { id: true }
	});
	return { id, accountId: account.id, categories: new Map() };
}

async function category(of: Member, name: string): Promise<string> {
	const known = of.categories.get(name);
	if (known) return known;
	const { id } = await prisma.category.create({
		data: { userId: of.id, name, nameKey: computeNameKey(name) },
		select: { id: true }
	});
	of.categories.set(name, id);
	return id;
}

async function spend(
	of: Member,
	date: string,
	cents: number,
	extra: {
		label?: string;
		categoryName?: string;
		unit?: typeof EUR;
		type?: 'income' | 'expense';
		natureManual?: 'transfer' | 'investment';
		splits?: Array<{ categoryName: string; cents: number }>;
		source?: 'csv' | 'adjustment';
	} = {}
): Promise<string> {
	const splits = await Promise.all(
		(extra.splits ?? []).map(async (part, position) => ({
			categoryId: await category(of, part.categoryName),
			amountCents: BigInt(part.cents),
			position
		}))
	);
	const { id } = await prisma.transaction.create({
		data: {
			userId: of.id,
			accountId: of.accountId,
			categoryId: await category(of, extra.categoryName ?? 'Food'),
			date: new Date(`${date}T00:00:00.000Z`),
			label: extra.label ?? 'Shop',
			amountCents: BigInt(cents),
			...(extra.unit ?? EUR),
			type: extra.type ?? 'expense',
			source: extra.source ?? 'csv',
			natureManual: extra.natureManual ?? null,
			...(splits.length > 0 && { splits: { create: splits } })
		},
		select: { id: true }
	});
	return id;
}

const checking = (of: Member, name: string, cents: number, extra: object = {}) =>
	prisma.netWorthAccount.create({
		data: { userId: of.id, name, type: 'checking', balanceCents: BigInt(cents), ...EUR, ...extra },
		select: { id: true }
	});

const connection = (of: Member, aspspName: string, days: number | null, status = 'active') =>
	prisma.bankConnection.create({
		data: {
			userId: of.id,
			provider: 'enable-banking',
			aspspName,
			status: status as 'active',
			consentExpiresAt: days === null ? null : new Date(NOW.getTime() + days * DAY)
		},
		select: { id: true }
	});

const OFF: AlertSettingsInput = {
	consentExpiry: false,
	weeklyDigest: false,
	budgetLimit: false,
	largeCharge: null,
	lowBalance: null,
	currency: 'EUR'
};
const choose = (of: Member, chosen: Partial<AlertSettingsInput>) =>
	saveAlertSettings(of.id, { ...OFF, ...chosen });

const alertsOf = async (of: Member, now = NOW) =>
	(await readInbox(of.id, now)).alerts.map(({ alert }) => alert);
const keysOf = async (of: Member, now = NOW) => (await alertsOf(of, now)).map(({ key }) => key);

beforeEach(async () => {
	env.BANK_SYNC_ENABLED = 'true';
	member = await makeMember();
	other = await makeMember();
});

afterAll(async () => {
	delete env.BANK_SYNC_ENABLED;
	if (createdUserIds.length > 0) {
		// A split holds on to its category, which the server engines check before the cascade is done.
		await prisma.transaction.deleteMany({ where: { userId: { in: createdUserIds } } });
		await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
	}
});

describe('alerts with nothing chosen', () => {
	it('raises the consent and the digest alone, and stores nothing', async () => {
		await connection(member, 'Bank', 3);
		await checking(member, 'Main', -5);
		await spend(member, '2026-12-08', 500_000);
		await prisma.monthlyBudget.create({
			data: { userId: member.id, categoryName: 'Food', amountCents: 1n, ...EUR }
		});

		expect([
			(await alertsOf(member)).map(({ kind }) => kind),
			await prisma.alertSettings.count({ where: { userId: member.id } })
		]).toEqual([['consent', 'digest'], 0]);
	});

	it('is empty for a member with nothing, whatever another member has', async () => {
		await connection(other, 'Bank', 3);
		await spend(other, '2026-12-08', 500_000);
		expect([await alertsOf(member), await countUnreadAlerts(member.id, NOW)]).toEqual([[], 0]);
	});
});

describe('consent', () => {
	it('tells a connection seven days before its end, then once it ended or was refused', async () => {
		await connection(member, 'Far', 7.1);
		await connection(member, 'Soon', 7);
		await connection(member, 'Past', -1);
		await connection(member, 'Refused', 90, 'error');
		await connection(member, 'NoDate', null);
		const alerts = await alertsOf(member);
		expect(
			alerts.map((alert) => alert.kind === 'consent' && [alert.bank, alert.state, alert.expiresOn])
		).toEqual([
			['Past', 'ended', null],
			['Soon', 'soon', '2026-12-23'],
			['Refused', 'ended', null]
		]);
	});

	it('tells a second refusal as new once a sync has worked in between', async () => {
		const { id } = await connection(member, 'Refused', null, 'error');
		const first = await keysOf(member);
		await prisma.bankConnection.update({ where: { id }, data: { lastCompleteSyncAt: NOW } });
		expect([first.length, (await keysOf(member))[0] === first[0]]).toEqual([1, false]);
	});

	it('keeps an end that is near as one alert while the daily sync goes on', async () => {
		const { id } = await connection(member, 'Soon', 5);
		const first = await keysOf(member);
		await prisma.bankConnection.update({ where: { id }, data: { lastCompleteSyncAt: NOW } });
		expect([first.length, await keysOf(member)]).toEqual([1, first]);
	});

	it('says nothing where bank sync is off, since it could not be renewed there', async () => {
		await connection(member, 'Soon', 3);
		env.BANK_SYNC_ENABLED = 'false';
		expect(await alertsOf(member)).toEqual([]);
	});
});

describe('low balance', () => {
	it('tells the checking accounts strictly under the amount, deleted ones and savings aside', async () => {
		await checking(member, 'Under', 9_999);
		await checking(member, 'Equal', 10_000);
		await checking(member, 'Gone', 0, { deletedAt: NOW });
		await checking(member, 'Savings', 0, { type: 'savings' });
		await checking(other, 'Theirs', 0);
		await choose(member, { lowBalance: '100' });
		expect((await alertsOf(member)).map((a) => a.kind === 'balance' && a.account)).toEqual([
			'Under'
		]);
	});

	it('compares an account in another currency at the rate, and none without one', async () => {
		await prisma.memberRate.create({
			data: {
				userId: member.id,
				currency: 'USD',
				date: new Date('2026-12-15T00:00:00.000Z'),
				rate: '2'
			}
		});
		// 100 € is 200 $: 150 $ is under it, 250 $ is not, and a pound has no rate.
		await checking(member, 'Under', 15_000, USD);
		await checking(member, 'Over', 25_000, USD);
		await checking(member, 'NoRate', 0, { currency: 'GBP' });
		await choose(member, { lowBalance: '100' });
		expect(await alertsOf(member)).toMatchObject([
			{ kind: 'balance', account: 'Under', balanceCents: 15_000, currency: 'USD' }
		]);
	});

	it('is one alert a month, whatever the balance does under the amount', async () => {
		const { id } = await checking(member, 'Under', 5_000);
		await choose(member, { lowBalance: '100' });
		const first = await keysOf(member);
		await prisma.netWorthAccount.update({ where: { id }, data: { balanceCents: 4_000n } });
		expect([await keysOf(member), await keysOf(member, new Date('2027-01-02T00:00:00Z'))]).toEqual([
			first,
			[`balance:${id}:2027-01`]
		]);
	});
});

describe('budgets', () => {
	it('tells a budget near its limit, and again as new once over', async () => {
		await prisma.monthlyBudget.create({
			data: { userId: member.id, categoryName: 'Food', amountCents: 10_000n, ...EUR }
		});
		await choose(member, { budgetLimit: true });
		await spend(member, '2026-12-02', 7_900);
		const below = await alertsOf(member);
		await spend(member, '2026-12-03', 100);
		const near = await alertsOf(member);
		await markAlertsSeen(
			member.id,
			near.map(({ key }) => key),
			NOW
		);
		const seen = await countUnreadAlerts(member.id, NOW);
		await spend(member, '2026-12-04', 2_001);

		expect(below).toEqual([]);
		expect(near).toMatchObject([
			{ kind: 'budget', status: 'near_limit', spentCents: 8_000, limitCents: 10_000 }
		]);
		expect(seen).toBe(0);
		expect(await readInbox(member.id, NOW)).toMatchObject({
			alerts: [{ unread: true, alert: { status: 'over_budget' } }]
		});
	});
});

describe('large charges', () => {
	const labels = async (of: Member) =>
		(await alertsOf(of)).map((a) => a.kind === 'charge' && a.label);

	it('tells the expenses of 30 days at the amount or above, newest first', async () => {
		await spend(member, '2026-12-01', 10_000, { label: 'equal' });
		await spend(member, '2026-12-01', 9_999, { label: 'under' });
		await spend(member, '2026-12-16', -20_000, { label: 'signed, today' });
		await spend(member, '2026-11-17', 20_000, { label: 'day thirty' });
		await spend(member, '2026-11-16', 20_000, { label: 'day thirty-one' });
		await spend(member, '2026-12-17', 20_000, { label: 'tomorrow' });
		await spend(member, '2026-12-05', 90_000, { label: 'salary', type: 'income' });
		await spend(other, '2026-12-05', 90_000, { label: 'theirs' });
		await choose(member, { largeCharge: '100' });
		expect(await labels(member)).toEqual(['signed, today', 'equal', 'day thirty']);
	});

	it('leaves out money moved, and judges a split on the part spent', async () => {
		await prisma.categoryNatureMapping.create({
			data: {
				userId: member.id,
				categoryName: 'Moved',
				categoryNameKey: computeNameKey('Moved'),
				nature: 'transfer'
			}
		});
		await spend(member, '2026-12-05', 50_000, { label: 'by hand', natureManual: 'transfer' });
		await spend(member, '2026-12-05', 50_000, { label: 'invested', natureManual: 'investment' });
		await spend(member, '2026-12-05', 50_000, { label: 'by category', categoryName: 'Moved' });
		await spend(member, '2026-12-05', 50_000, {
			label: 'mostly moved',
			splits: [
				{ categoryName: 'Moved', cents: 45_000 },
				{ categoryName: 'Food', cents: 5_000 }
			]
		});
		await spend(member, '2026-12-05', 50_000, {
			label: 'mostly spent',
			splits: [
				{ categoryName: 'Moved', cents: 5_000 },
				{ categoryName: 'Food', cents: 45_000 }
			]
		});
		await choose(member, { largeCharge: '100' });
		expect(await labels(member)).toEqual(['mostly spent']);
	});

	// #187: a difference the member had the app close is no payment made.
	it('leaves a statement adjustment out, and out of the proposed amount', async () => {
		await choose(member, { largeCharge: '100' });
		await spend(member, '2026-12-10', 90_000, { source: 'adjustment' });
		await spend(member, '2026-11-10', 90_000, { source: 'adjustment' });
		expect(await alertsOf(member)).toEqual([]);
		expect((await suggestThresholds(member.id, EUR, NOW)).largeChargeCents).toBeNull();
	});

	it('judges a foreign charge at the rate of its date and shows it as stored', async () => {
		for (const [currency, rate] of [
			['USD', '2'],
			['GBP', '0.5']
		]) {
			await prisma.memberRate.create({
				data: {
					userId: member.id,
					currency,
					date: new Date('2026-12-01T00:00:00.000Z'),
					rate
				}
			});
		}
		await spend(member, '2026-12-05', 19_900, { label: 'under', unit: USD });
		await spend(member, '2026-12-05', 20_000, { label: 'equal', unit: USD });
		// 60 £ is 120 €: a figure under the amount before conversion, over it after.
		await spend(member, '2026-12-04', 6_000, {
			label: 'pounds',
			unit: { currency: 'GBP', exponent: 2 }
		});
		await choose(member, { largeCharge: '100' });
		expect(await alertsOf(member)).toMatchObject([
			{ kind: 'charge', label: 'equal', amountCents: 20_000, currency: 'USD' },
			{ kind: 'charge', label: 'pounds', amountCents: 6_000, currency: 'GBP' }
		]);
	});
});

describe('weekly digest', () => {
	it('sums the last whole week, Monday to Sunday', async () => {
		await spend(member, '2026-12-06', 1);
		await spend(member, '2026-12-07', 1_000);
		await spend(member, '2026-12-13', 200);
		await spend(member, '2026-12-13', 5_000, { type: 'income' });
		await spend(member, '2026-12-14', 1);
		await spend(member, '2026-12-08', 700, { unit: USD });
		const { alerts, digest } = await readInbox(member.id, NOW);
		expect([alerts.map(({ alert }) => alert.key), digest]).toEqual([
			['digest:2026-12-07'],
			{
				expenseCents: 1_200,
				incomeCents: 5_000,
				leftOut: { count: 1, currencies: ['USD'] },
				...EUR
			}
		]);
	});

	it('says nothing for a week without a row', async () => {
		await spend(member, '2026-12-06', 1);
		await spend(member, '2026-12-14', 1);
		expect(await alertsOf(member)).toEqual([]);
	});
});

describe('every alert off', () => {
	it('is told apart from having nothing to say', async () => {
		const allOff = async () => (await readInbox(member.id, NOW)).allOff;
		expect(await allOff()).toBe(false);
		await choose(member, {});
		expect(await allOff()).toBe(true);
		const oneOn = [
			{ consentExpiry: true },
			{ weeklyDigest: true },
			{ budgetLimit: true },
			{ largeCharge: '10' },
			{ lowBalance: '0' }
		];
		for (const chosen of oneOn) {
			await choose(member, chosen);
			expect(await allOff(), JSON.stringify(chosen)).toBe(false);
		}
	});
});

describe('what was seen', () => {
	const readRows = (of: Member) =>
		prisma.alertRead
			.findMany({ where: { userId: of.id }, select: { alertKey: true } })
			.then((rows) => rows.map(({ alertKey }) => alertKey).sort());

	it('stores only the posted keys that are current alerts of the member', async () => {
		await connection(member, 'Mine', 3);
		await spend(member, '2026-12-08', 100);
		await connection(other, 'Theirs', 3);
		await spend(other, '2026-12-08', 100);
		const [mine, digest] = await keysOf(member);
		const [theirs] = await keysOf(other);
		// Both members have the same digest key: one seeing it leaves it new for the other.
		await markAlertsSeen(other.id, [digest], NOW);

		await markAlertsSeen(member.id, [mine, mine, theirs, 'digest:2027-01-04', 'typed'], NOW);
		await markAlertsSeen(member.id, [mine], NOW);

		expect([
			await readRows(member),
			await readRows(other),
			await countUnreadAlerts(member.id, NOW),
			await countUnreadAlerts(other.id, NOW),
			(await readInbox(member.id, NOW)).alerts.map(({ alert, unread }) => [alert.key, unread])
		]).toEqual([
			[mine],
			[digest],
			1,
			1,
			[
				[mine, false],
				[digest, true]
			]
		]);
	});

	it('survives two tabs marking the same alert at once', async () => {
		await connection(member, 'Mine', 3);
		const keys = await keysOf(member);
		await Promise.all([1, 2, 3].map(() => markAlertsSeen(member.id, keys, NOW)));
		expect(await readRows(member)).toEqual(keys);
	});

	it('drops the old marks of alerts that are gone, the member’s own only', async () => {
		const old = new Date(NOW.getTime() - 366 * DAY);
		const recent = new Date(NOW.getTime() - 364 * DAY);
		await connection(member, 'Mine', -400);
		const current = (await keysOf(member))[0];
		await prisma.alertRead.createMany({
			data: [
				{ userId: member.id, alertKey: 'old', readAt: old },
				{ userId: member.id, alertKey: current, readAt: old },
				{ userId: member.id, alertKey: 'recent', readAt: recent },
				{ userId: other.id, alertKey: 'old', readAt: old }
			]
		});
		await markAlertsSeen(member.id, [], NOW);
		expect([await readRows(member), await readRows(other)]).toEqual([
			[current, 'recent'].sort(),
			['old']
		]);
	});
});

describe('settings', () => {
	it('keeps the whole choice, one member’s never another’s', async () => {
		const chosen = {
			consentExpiry: true,
			budgetLimit: true,
			largeCharge: '12,5',
			lowBalance: '-3'
		};
		expect([
			await choose(member, chosen),
			await readAlertSettings(member.id),
			await readAlertSettings(other.id)
		]).toEqual([
			{ refused: [] },
			{
				consentExpiry: true,
				weeklyDigest: false,
				budgetLimit: true,
				largeChargeCents: 1_250,
				lowBalanceCents: -300,
				unusualPercent: 30,
				unusualFromCents: null,
				denomination: EUR
			},
			{
				consentExpiry: true,
				weeklyDigest: true,
				budgetLimit: false,
				largeChargeCents: null,
				lowBalanceCents: null,
				unusualPercent: 30,
				unusualFromCents: null,
				denomination: EUR
			}
		]);
	});

	it.each([
		['largeCharge', '0'],
		['largeCharge', '-5'],
		['largeCharge', 'abc'],
		['largeCharge', '10000000001'],
		['lowBalance', ''],
		['lowBalance', '100000000001']
	] as const)(
		'refuses %s « %s », keeps the stored one and saves the rest',
		async (field, typed) => {
			await choose(member, { largeCharge: '10', lowBalance: '20' });
			const result = await choose(member, {
				budgetLimit: true,
				largeCharge: '10',
				lowBalance: '20',
				[field]: typed
			});
			const { budgetLimit, largeChargeCents, lowBalanceCents } = await readAlertSettings(member.id);
			expect([result, budgetLimit, largeChargeCents, lowBalanceCents]).toEqual([
				{ refused: [field] },
				true,
				1_000,
				2_000
			]);
		}
	);

	it('does not store an amount typed beside another currency than the one it would be in', async () => {
		const result = await choose(member, { largeCharge: '50000', lowBalance: '5', currency: 'JPY' });
		const { largeChargeCents, lowBalanceCents } = await readAlertSettings(member.id);
		expect([result, largeChargeCents, lowBalanceCents]).toEqual([
			{ refused: ['largeCharge', 'lowBalance'] },
			null,
			null
		]);
	});

	describe('unusual spending (#1739)', () => {
		const unusualOf = async ({ id }: Member) => {
			const { unusualPercent, unusualFromCents } = await readAlertSettings(id);
			return [unusualPercent, unusualFromCents];
		};

		it('is the choice of one member, turned off by null and kept when it is not named', async () => {
			await choose(member, { unusual: { percent: 50, from: '100' } });
			await choose(member, { budgetLimit: true });
			const kept = await unusualOf(member);
			await choose(member, { unusual: null });
			expect([kept, await unusualOf(member), await unusualOf(other)]).toEqual([
				[50, 10_000],
				[null, null],
				[30, null]
			]);
		});

		it.each(['0', '-5', 'abc', '10000000001'])(
			'refuses « %s » and saves the rest',
			async (from) => {
				await choose(member, { unusual: { percent: 50, from: '100' } });
				const result = await choose(member, { unusual: { percent: 20, from } });
				expect([result, await unusualOf(member)]).toEqual([
					{ refused: ['unusualFrom'] },
					[20, 10_000]
				]);
			}
		);

		it('reads an increase that is not on the list as the default', async () => {
			await choose(member, { unusual: { percent: 50, from: '100' } });
			await prisma.alertSettings.update({
				where: { userId: member.id },
				data: { unusualPercent: 31 }
			});
			const { alertSettings } = await buildBackupExport(member.id);
			expect([await unusualOf(member), alertSettings[0].unusualPercent]).toEqual([
				[30, 10_000],
				30
			]);
		});

		// The default is on without a choice, so saving another alert must not tie every amount to
		// today's base currency.
		it('stores the default amount as no choice, so it follows the base', async () => {
			await choose(member, { unusual: { percent: 30, from: '20' } });
			await prisma.user.update({ where: { id: member.id }, data: { baseCurrency: 'JPY' } });
			expect((await readAlertSettings(member.id)).denomination.currency).toBe('JPY');
			await choose(other, { unusual: { percent: 30, from: '21' } });
			await prisma.user.update({ where: { id: other.id }, data: { baseCurrency: 'JPY' } });
			expect((await readAlertSettings(other.id)).denomination.currency).toBe('EUR');
		});
	});

	it('keeps an amount in the currency it was typed in after the base changes', async () => {
		await choose(member, { largeCharge: '100' });
		await prisma.user.update({ where: { id: member.id }, data: { baseCurrency: 'JPY' } });
		const kept = await readAlertSettings(member.id);
		await choose(member, { largeCharge: null });
		expect([kept.denomination, (await readAlertSettings(member.id)).denomination]).toEqual([
			EUR,
			{ currency: 'JPY', exponent: 0 }
		]);
	});
});

describe('suggested amounts', () => {
	it('starts from three whole months: twice the usual largest charge, the lowest balance', async () => {
		await spend(member, '2026-09-10', 4_000);
		await spend(member, '2026-10-10', 60_000);
		await spend(member, '2026-11-10', 5_100);
		await spend(member, '2026-08-31', 90_000);
		await spend(member, '2026-12-01', 90_000);
		await spend(other, '2026-10-10', 1_000_000);
		const { id } = await checking(member, 'Main', 50_000);
		const snapshot = (balanceCents: bigint, capturedAt: string) =>
			prisma.netWorthSnapshot.create({
				data: {
					userId: member.id,
					accountId: id,
					type: 'checking',
					balanceCents,
					...EUR,
					capturedAt: new Date(capturedAt)
				}
			});
		await snapshot(12_345n, '2026-10-01T00:00:00Z');
		await snapshot(100n, '2026-08-01T00:00:00Z');
		await checking(other, 'Theirs', 0);
		expect(await suggestThresholds(member.id, EUR, NOW)).toEqual({
			largeChargeCents: 11_000,
			lowBalanceCents: 12_000
		});
	});

	it('never proposes more than its own form takes', async () => {
		await spend(member, '2026-10-10', 900_000_000_000);
		await checking(member, 'Main', 20_000_000_000_000);
		const { largeChargeCents, lowBalanceCents } = await suggestThresholds(member.id, EUR, NOW);
		expect([largeChargeCents, lowBalanceCents]).toEqual([1_000_000_000_000, 10_000_000_000_000]);
	});

	it('suggests nothing without a row to start from', async () => {
		expect(await suggestThresholds(member.id, EUR, NOW)).toEqual({
			largeChargeCents: null,
			lowBalanceCents: null
		});
	});
});

describe('the backup', () => {
	it('carries the choice, and a restore clears what was seen', async () => {
		await choose(member, {
			budgetLimit: true,
			largeCharge: '10000000000',
			lowBalance: '-100000000000',
			unusual: { percent: 100, from: '55' }
		});
		const before = await readAlertSettings(member.id);
		const file = backupExportSchema.parse(
			JSON.parse(JSON.stringify(await buildBackupExport(member.id)))
		);
		await choose(member, { lowBalance: '1' });
		await choose(other, { lowBalance: '7' });
		await prisma.alertRead.createMany({
			data: [member, other].map(({ id }) => ({ userId: id, alertKey: 'k', readAt: NOW }))
		});

		await restoreBackup(member.id, file);

		expect([
			await readAlertSettings(member.id),
			(await readAlertSettings(other.id)).lowBalanceCents,
			await prisma.alertRead.count({ where: { userId: member.id } }),
			await prisma.alertRead.count({ where: { userId: other.id } })
		]).toEqual([before, 700, 0, 1]);
	});

	it('restores the default alerts from a file written before them', async () => {
		await choose(member, { lowBalance: '1' });
		const { alertSettings: _dropped, ...older } = await buildBackupExport(member.id);
		await restoreBackup(member.id, backupExportSchema.parse(older));
		expect(await prisma.alertSettings.count({ where: { userId: member.id } })).toBe(0);
	});
});
