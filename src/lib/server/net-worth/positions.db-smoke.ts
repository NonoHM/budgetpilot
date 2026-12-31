import { env } from '$env/dynamic/private';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isHttpError } from '@sveltejs/kit';
import { prisma } from '$lib/server/db';
import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { formatShortDate } from '$lib/domain/dateFormat';
import * as m from '$lib/paraglide/messages';
import { linkNetWorthAccount } from '$lib/server/accounts/service';
import { buildBackupExport } from '$lib/server/backup/export';
import { restoreBackup } from '$lib/server/backup/import';
import { parseBackupExport } from '$lib/server/backup/schema';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { changePositions, readGains, readPositions, type PositionChange } from './positions';
import {
	createNetWorthAccount,
	deleteNetWorthAccount,
	recordSyncedBalance,
	updateNetWorthAccount
} from './service';

// A refused reference writes `authz_fail`, whose user pseudonym is keyed by this secret.
env.RATE_LIMIT_HASH_SECRET = 'e5'.repeat(32);

/**
 * The balance of an investment account is its positions plus its cash, whatever writes it (#1460).
 * On a real engine: ownership, the unique key and the lock are what a fake would decide itself.
 */

if (!process.env.DATABASE_URL || /(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('Set DATABASE_URL to a throwaway database: this suite writes to it.');
}

let userId: string;
let otherUserId: string;
let accountId: string;

const member = async () =>
	(
		await prisma.user.create({
			data: {
				email: `positions-${crypto.randomUUID()}@budgetpilot.invalid`,
				passwordHash: 'db-smoke-not-a-real-hash'
			},
			select: { id: true }
		})
	).id;

const open = async (owner: string, balance = '1000', type = 'investment') =>
	(await createNetWorthAccount(owner, { name: 'PEA', type, balance, currency: 'EUR' })).id;

beforeEach(async () => {
	userId = await member();
	otherUserId = await member();
	accountId = await open(userId);
});

const FUND = { kind: 'save', id: null, name: 'World ETF', quantity: '10', price: '50' } as const;
const add = (over: Partial<Extract<PositionChange, { kind: 'save' }>> = {}): PositionChange => ({
	...FUND,
	paid: '',
	currency: null,
	...over
});

const exported = async () => JSON.parse(JSON.stringify(await buildBackupExport(userId)));
const seenNow = async () => (await readPositions(userId, accountId)).seen;

/** What a window posts: the state it was opened on, the cash it shows, and one change. */
async function change(
	change: PositionChange,
	cash = '500',
	seen?: string,
	worth: string | null = null
) {
	const form = { change, cash, seen: seen ?? (await seenNow()), worth };
	await changePositions(userId, accountId, form, 'en');
}

async function refusal(run: Promise<unknown>): Promise<number | string> {
	try {
		await run;
		return 'accepted';
	} catch (caught) {
		return isHttpError(caught) ? caught.status : String(caught);
	}
}

const stored = async () => {
	const account = await prisma.netWorthAccount.findUniqueOrThrow({ where: { id: accountId } });
	const newest = await prisma.netWorthSnapshot.findFirstOrThrow({
		where: { accountId },
		orderBy: [{ capturedAt: 'desc' }, { id: 'desc' }]
	});
	const positions = await prisma.investmentPosition.count({ where: { accountId } });
	return {
		balance: Number(account.balanceCents),
		cash: account.cashCents === null ? null : Number(account.cashCents),
		curve: Number(newest.balanceCents),
		positions
	};
};

async function syncedBucket(): Promise<string> {
	const { id: bankConnectionId } = await prisma.bankConnection.create({
		data: { userId, provider: 'mock', aspspName: 'Banque Imaginaire', status: 'active' }
	});
	const name = 'Compte titres';
	const { id } = await prisma.account.create({
		data: {
			...DEFAULT_DENOMINATION,
			userId,
			name,
			nameKey: computeNameKey(name),
			source: 'mock_connector',
			bankConnectionId,
			providerAccountId: crypto.randomUUID()
		}
	});
	return id;
}

describe('the balance is the positions plus the cash', () => {
	it('through every change, on the account and on its curve', async () => {
		await change(add());
		expect(await stored()).toEqual({
			balance: 100_000,
			cash: 50_000,
			curve: 100_000,
			positions: 1
		});

		await change(add({ name: 'Bitcoin', quantity: '0.00012345', price: '84321.5', paid: '9' }));
		expect(await stored()).toMatchObject({ balance: 101_041, curve: 101_041, positions: 2 });

		const { positions } = await readPositions(userId, accountId);
		const [fund, coin] = [
			positions.find(({ name }) => name === 'World ETF')!,
			positions.find(({ name }) => name === 'Bitcoin')!
		];
		expect(coin).toMatchObject({ quantity: '0.00012345', valueCents: 1_041, paidCents: 900 });

		await change({ kind: 'prices', prices: [{ id: fund.id, price: '60' }] }, '500');
		expect(await stored()).toMatchObject({ balance: 111_041, curve: 111_041 });

		await change({ kind: 'prices', prices: [] }, '-20');
		expect(await stored()).toMatchObject({ balance: 59_041, cash: -2_000, curve: 59_041 });

		await change({ kind: 'remove', id: coin.id }, '0');
		expect(await stored()).toMatchObject({ balance: 60_000, cash: 0, positions: 1 });
	});

	it('goes back to one balance with the last position, and keeps the cash as that balance', async () => {
		await change(add());
		const [{ id }] = (await readPositions(userId, accountId)).positions;
		await change({ kind: 'remove', id }, '730');
		expect(await stored()).toEqual({ balance: 73_000, cash: null, curve: 73_000, positions: 0 });
	});

	it('dates a price the day it changes, and leaves the others as they were', async () => {
		await change(add());
		await change(add({ name: 'Bond fund' }));
		await prisma.investmentPosition.updateMany({
			where: { accountId },
			data: { pricedOn: '2026-01-02' }
		});
		const { positions } = await readPositions(userId, accountId);
		await change({
			kind: 'prices',
			prices: positions.map(({ id, name }) => ({ id, price: name === 'Bond fund' ? '50' : '51' }))
		});
		const after = (await readPositions(userId, accountId)).positions;
		expect(Object.fromEntries(after.map(({ name, pricedOn }) => [name, pricedOn]))).toEqual({
			'World ETF': new Date().toISOString().slice(0, 10),
			'Bond fund': '2026-01-02'
		});
	});

	it('shows a gap an older version left, and does not absorb it', async () => {
		await change(add());
		await prisma.netWorthAccount.update({
			where: { id: accountId },
			data: { balanceCents: 120_000n }
		});
		const read = await readPositions(userId, accountId);
		expect(read).toMatchObject({ balanceCents: 120_000, cashCents: 50_000, gapCents: 20_000 });
	});
});

it('gives a page what it can send: plain rows', async () => {
	await change(add());
	const read = await readPositions(userId, accountId);
	// A row of the database carries a symbol, which SvelteKit refuses to send to a page.
	expect(read.positions.flatMap((position) => Object.getOwnPropertySymbols(position))).toEqual([]);
});

describe('one form, one change', () => {
	it('sent twice, makes one position and says so both times', async () => {
		const seen = await seenNow();
		await change(add(), '500', seen);
		await change(add(), '500', seen);
		expect(await stored()).toMatchObject({ balance: 100_000, positions: 1 });
	});

	it('sent twice at the same moment, makes one position', async () => {
		const seen = await seenNow();
		const both = await Promise.all([1, 2].map(() => refusal(change(add(), '500', seen))));
		expect(both).toEqual(['accepted', 'accepted']);
		expect(await stored()).toMatchObject({ balance: 100_000, positions: 1 });
	});

	it('is refused when the account changed since the window opened', async () => {
		const seen = await seenNow();
		await change(add());
		expect(await refusal(change(add({ name: 'Bond fund' }), '1000', seen))).toBe(409);
		expect(await stored()).toMatchObject({ balance: 100_000, positions: 1 });
	});

	it('is refused when only the balance changed since, before the first position', async () => {
		const seen = await seenNow();
		await updateNetWorthAccount(userId, accountId, {
			name: 'PEA',
			type: 'investment',
			balance: '4000'
		});
		expect(await refusal(change(add(), '500', seen))).toBe(409);
	});

	it('refuses the same position added again from a new window, and keeps the cash', async () => {
		await change(add());
		// The window took its value off the cash: accepted as the form sent twice, 500 are lost.
		expect(await refusal(change(add(), '0'))).toBe(400);
		expect(await stored()).toMatchObject({ balance: 100_000, cash: 50_000, positions: 1 });
	});

	it('keeps a total paid that the form does not carry', async () => {
		await change(add({ paid: '450' }));
		const [{ id }] = (await readPositions(userId, accountId)).positions;
		await change(add({ id, price: '51', paid: null }));
		const [position] = (await readPositions(userId, accountId)).positions;
		expect(position).toMatchObject({ price: '51', paidCents: 45_000 });
	});

	it('refuses a second position of the same name, in any case or accents', async () => {
		await change(add());
		expect(await refusal(change(add({ name: 'WORLD etf', quantity: '3' })))).toBe(400);
	});

	it.each([
		['name', { name: '  ' }],
		['name', { name: 'x'.repeat(121) }],
		['quantity', { quantity: '0' }],
		['price', { price: '-1' }],
		['paid', { paid: '-1' }],
		['value', { quantity: '999999999999', price: '999999999999' }]
	])('refuses a wrong %s and writes nothing', async (_, wrong) => {
		expect(await refusal(change(add(wrong)))).toBe(400);
		expect(await stored()).toEqual({ balance: 100_000, cash: null, curve: 100_000, positions: 0 });
	});

	it('refuses positions on an account that is not an investment', async () => {
		const savings = await createNetWorthAccount(userId, {
			name: 'Livret',
			type: 'savings',
			balance: '10'
		});
		accountId = savings.id;
		expect(await refusal(change(add()))).toBe(400);
	});
});

describe('one form, after another change', () => {
	it('that removes a position twice is done the second time', async () => {
		await change(add());
		const [{ id }] = (await readPositions(userId, accountId)).positions;
		const seen = await seenNow();
		await change({ kind: 'remove', id }, '730', seen);
		expect(await refusal(change({ kind: 'remove', id }, '730', seen))).toBe('accepted');
		expect(await stored()).toMatchObject({ balance: 73_000, positions: 0 });
	});

	it('that prices a position removed since is out of date, not a stranger’s', async () => {
		await change(add());
		const [{ id }] = (await readPositions(userId, accountId)).positions;
		const seen = await seenNow();
		await change({ kind: 'remove', id }, '730');
		const late = change({ kind: 'prices', prices: [{ id, price: '1' }] }, '0', seen);
		expect(await refusal(late)).toBe(409);
	});

	it('writes all of a change to an account named with a space after it', async () => {
		await change(add());
		const { positions, seen } = await readPositions(userId, accountId);
		const prices = [{ id: positions[0].id, price: '60' }];
		await changePositions(
			userId,
			`${accountId} `,
			{ change: { kind: 'prices', prices }, cash: '700', worth: null, seen },
			'en'
		);
		expect(await stored()).toMatchObject({ balance: 130_000, cash: 70_000, curve: 130_000 });
		expect((await readPositions(userId, accountId)).positions[0].price).toBe('60');
	});

	it('is the balance even beside one dated later than today', async () => {
		await prisma.netWorthSnapshot.updateMany({
			where: { accountId },
			data: { capturedAt: new Date(Date.now() + 2 * 86_400_000) }
		});
		await change(add(), '730');
		expect(await stored()).toMatchObject({ balance: 123_000, cash: 73_000, curve: 123_000 });
	});
});

describe('after an older version, which knows no positions', () => {
	const typed = (type: string, balance = '1000') =>
		refusal(updateNetWorthAccount(userId, accountId, { name: 'PEA', type, balance }));

	it('an account it made a savings one is an ordinary balance, and can come back', async () => {
		await change(add());
		await prisma.netWorthAccount.update({ where: { id: accountId }, data: { type: 'savings' } });
		expect(await typed('savings', '1200')).toBe('accepted');
		expect(await stored()).toMatchObject({ balance: 120_000 });

		expect(await typed('investment', '1200')).toBe('accepted');
		expect(await readPositions(userId, accountId)).toMatchObject({
			balanceCents: 120_000,
			cashCents: 50_000,
			gapCents: 20_000
		});
		expect(await typed('savings', '1200')).toBe(409);
	});

	it.each([
		['deleted', { deletedAt: new Date() }],
		['of another type', { type: 'savings' as const }]
	])('an account %s with its positions still makes a backup that restores', async (_, left) => {
		await change(add());
		await prisma.netWorthAccount.update({ where: { id: accountId }, data: left });
		const read = parseBackupExport(JSON.parse(JSON.stringify(await buildBackupExport(userId))));
		expect(read.success).toBe(true);
		await restoreBackup(otherUserId, read.data!);
		expect(await prisma.investmentPosition.count({ where: { userId: otherUserId } })).toBe(1);
	});
});

describe('another member', () => {
	it('reads and changes nothing', async () => {
		await change(add());
		const { seen, positions } = await readPositions(userId, accountId);
		const as = (sent: PositionChange) =>
			refusal(
				changePositions(
					otherUserId,
					accountId,
					{ change: sent, cash: '0', worth: null, seen },
					'en'
				)
			);
		expect(await refusal(readPositions(otherUserId, accountId))).toBe(404);
		expect(await as({ kind: 'remove', id: positions[0].id })).toBe(404);
		expect(await as(add({ name: 'Mine' }))).toBe(404);
		expect(await stored()).toMatchObject({ balance: 100_000, positions: 1 });
	});

	it('cannot reach a position through an account of their own', async () => {
		await change(add());
		const [{ id }] = (await readPositions(userId, accountId)).positions;
		const theirs = await open(otherUserId);
		const { seen } = await readPositions(otherUserId, theirs);
		for (const sent of [
			{ kind: 'remove', id },
			{ kind: 'prices', prices: [{ id, price: '1' }] },
			add({ id })
		] as PositionChange[]) {
			const run = changePositions(
				otherUserId,
				theirs,
				{ change: sent, cash: '0', worth: null, seen },
				'en'
			);
			expect(await refusal(run)).toBe(404);
		}
		expect(await stored()).toMatchObject({ balance: 100_000, positions: 1 });
	});
});

describe('with positions, nothing else states the balance', () => {
	const form = (over: object) =>
		refusal(
			updateNetWorthAccount(userId, accountId, {
				name: 'PEA',
				type: 'investment',
				balance: '1000',
				...over
			})
		);
	const day = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);

	beforeEach(() => change(add()));

	it('keeps a new name, and refuses another balance or type', async () => {
		expect(await form({ name: 'PEA 2' })).toBe('accepted');
		expect(await form({ balance: '2000' })).toBe(409);
		expect(await form({ balance: '2000', asOfDate: day(0) })).toBe(409);
		expect(await form({ type: 'savings' })).toBe(409);
		// The reason is the type, not the balance that a new type states again.
		await expect(
			updateNetWorthAccount(userId, accountId, { name: 'PEA', type: 'savings', balance: '1000' })
		).rejects.toMatchObject({ body: { message: m.positions_error_type_kept() } });
		expect(await stored()).toEqual({
			balance: 100_000,
			cash: 50_000,
			curve: 100_000,
			positions: 1
		});
	});

	it('takes a balance for a day before the newest one, and only then', async () => {
		expect(await form({ balance: '700', asOfDate: day(3) })).toBe('accepted');
		expect(await stored()).toMatchObject({ balance: 100_000, curve: 100_000 });

		await prisma.netWorthSnapshot.deleteMany({ where: { accountId, balanceCents: 70_000n } });
		await prisma.netWorthSnapshot.updateMany({
			where: { accountId },
			data: { capturedAt: new Date(`${day(2)}T06:00:00Z`) }
		});
		expect(await form({ balance: '700', asOfDate: day(1) })).toBe(409);
		await expect(
			updateNetWorthAccount(userId, accountId, {
				name: 'PEA',
				type: 'investment',
				balance: '700',
				asOfDate: day(1)
			})
		).rejects.toMatchObject({
			body: { message: m.positions_error_past({ date: formatShortDate(day(2), 'en') }) }
		});
		expect(await form({ balance: '700', asOfDate: day(2) })).toBe(409);
		expect(await stored()).toMatchObject({ balance: 100_000, curve: 100_000 });
	});

	it('refuses the link of an account a bank keeps up to date', async () => {
		const bucket = await syncedBucket();
		const link = linkNetWorthAccount({ userId, accountId: bucket, netWorthAccountId: accountId });
		await expect(link).rejects.toMatchObject({ reason: 'net-worth-holds-positions' });
	});

	it('keeps its balance when a bank linked before comes back', async () => {
		await recordSyncedBalance(userId, accountId, 5, new Date(), DEFAULT_DENOMINATION);
		expect(await stored()).toMatchObject({ balance: 100_000, curve: 100_000 });
	});

	it('forgets the positions of a deleted account, and keeps its curve', async () => {
		await deleteNetWorthAccount(userId, accountId);
		expect(await stored()).toEqual({ balance: 100_000, cash: null, curve: 100_000, positions: 0 });
	});
});

it('an account a bank keeps up to date takes no first position', async () => {
	const bucket = await syncedBucket();
	await linkNetWorthAccount({ userId, accountId: bucket, netWorthAccountId: accountId });
	expect(await refusal(change(add()))).toBe(409);
	expect(await stored()).toMatchObject({ balance: 100_000, positions: 0 });
});

describe('the backup', () => {
	it('brings back the positions and the cash, twice as once', async () => {
		await change(add({ paid: '450.5' }));
		await change(add({ name: 'Bitcoin', quantity: '0.00012345', price: '84321.5' }));
		const { positions } = await readPositions(userId, accountId);
		const said = (rows: typeof positions) => rows.map((row) => ({ ...row, id: null }));
		const shown = said(positions);
		const file = await exported();

		for (let run = 0; run < 2; run += 1) {
			await restoreBackup(otherUserId, parseBackupExport(file).data!);
			const [{ id }] = await prisma.netWorthAccount.findMany({ where: { userId: otherUserId } });
			const restored = await readPositions(otherUserId, id);
			expect(said(restored.positions)).toEqual(shown);
			expect(restored).toMatchObject({ cashCents: 50_000, balanceCents: 101_041, gapCents: 0 });
			expect(await prisma.investmentPosition.count({ where: { userId: otherUserId } })).toBe(2);
		}
	});

	it('says nothing of positions for an account without any', async () => {
		const [account] = (await exported()).netWorthAccounts;
		expect(Object.keys(account)).not.toContain('positions');
		expect(Object.keys(account)).not.toContain('cashCents');
	});

	it.each([
		['no cash', { cashCents: undefined }],
		['cash and no position', { positions: undefined }]
	])('refuses positions with %s', async (_, wrong) => {
		await change(add());
		const file = await exported();
		Object.assign(file.netWorthAccounts[0], wrong);
		expect(parseBackupExport(JSON.parse(JSON.stringify(file))).success).toBe(false);
	});

	it.each([
		['a quantity written another way', { quantity: '10.0' }],
		['a price below zero', { price: '-1' }],
		['a day that is none', { pricedOn: '2026-02-30' }],
		['a value no balance holds', { quantity: '999999999999', price: '999999999999' }],
		['a quantity that is no number', { quantity: 'abc' }],
		['a price with a comma', { price: '1,5' }],
		['a quantity with a space', { quantity: '1 0' }]
	])('refuses %s, as a file and not as a fault', async (_, wrong) => {
		await change(add());
		const file = await exported();
		Object.assign(file.netWorthAccounts[0].positions[0], wrong);
		const { success, error } = parseBackupExport(file);
		expect(success).toBe(false);
		expect(JSON.stringify(error!.issues)).not.toContain('validator-raised');
	});

	it('refuses an exponent out of bounds without working out a value in it', async () => {
		await change(add());
		const file = await exported();
		// Ten million digits: seconds of a blocked server, were it raised to that power.
		Object.assign(file.netWorthAccounts[0], { currency: 'EUR', exponent: 10_000_000 });
		const started = performance.now();
		const { success, error } = parseBackupExport(file);
		expect(success).toBe(false);
		expect(JSON.stringify(error!.issues)).not.toContain('validator-raised');
		expect(performance.now() - started).toBeLessThan(200);
	});

	it('refuses two positions of one name', async () => {
		await change(add());
		const file = await exported();
		const { positions } = file.netWorthAccounts[0];
		positions.push({ ...positions[0], name: 'WORLD etf' });
		expect(parseBackupExport(file).success).toBe(false);
	});
});

describe('the gain of each account', () => {
	it('adds the positions with a price paid, and counts the others', async () => {
		await change(add({ paid: '400' }));
		await change(add({ name: 'Bonds', quantity: '1', price: '100' }));
		expect(await readGains(userId)).toEqual(
			new Map([[accountId, { cents: 10_000, paidCents: 40_000, counted: 1, of: 2 }]])
		);
	});

	it('is absent without a price paid, and once the account is deleted', async () => {
		await change(add());
		expect(await readGains(userId)).toEqual(new Map());
		await change(add({ name: 'Bonds', paid: '400' }));
		expect((await readGains(userId)).size).toBe(1);
		await deleteNetWorthAccount(userId, accountId);
		expect(await readGains(userId)).toEqual(new Map());
	});

	// An older version can change the type, and a backup can hold it: the positions state nothing.
	it('is absent from an account that is no longer an investment', async () => {
		await change(add({ paid: '400' }));
		await prisma.netWorthAccount.update({ where: { id: accountId }, data: { type: 'savings' } });
		expect(await readGains(userId)).toEqual(new Map());
	});

	it('is never of another member', async () => {
		await change(add({ paid: '400' }));
		expect(await readGains(otherUserId)).toEqual(new Map());
	});
});

describe('a price typed in another currency', () => {
	const today = () => new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
	const rate = (rate: string, currency: string, owner = userId) =>
		prisma.memberRate.upsert({
			where: { userId_currency_date: { userId: owner, currency, date: today() } },
			create: { userId: owner, currency, date: today(), rate },
			update: { rate }
		});
	const held = () =>
		prisma.investmentPosition.findFirstOrThrow({
			where: { accountId },
			select: { price: true, quotedPrice: true, quotedCurrency: true, pricedOn: true }
		});
	// A currency the ECB does not publish, so only the rate typed here can answer.
	const abroad = (over = {}) => add({ price: '100', currency: 'KWD', ...over });

	it('is converted at the rate of the day, and kept beside it', async () => {
		await rate('0.25', 'KWD');
		await change(abroad());
		expect(await held()).toMatchObject({
			price: '400',
			quotedPrice: '100',
			quotedCurrency: 'KWD'
		});
		expect(await stored()).toMatchObject({ balance: 450_000, cash: 50_000, positions: 1 });
	});

	it('keeps its value and its day while the price typed stays, whatever the rate becomes', async () => {
		await rate('0.25', 'KWD');
		await change(abroad());
		await prisma.investmentPosition.updateMany({
			where: { accountId },
			data: { pricedOn: '2026-01-05' }
		});
		await rate('0.5', 'KWD');
		const { positions } = await readPositions(userId, accountId);
		const prices = (price: string): PositionChange => ({
			kind: 'prices',
			prices: [{ id: positions[0].id, price }]
		});
		await change(prices('100'));
		await change(abroad({ id: positions[0].id, name: 'World' }));
		expect(await held()).toMatchObject({ price: '400', pricedOn: '2026-01-05' });
		await change(prices('110'));
		expect(await held()).toMatchObject({ price: '220', quotedPrice: '110' });
		expect((await held()).pricedOn).not.toBe('2026-01-05');
	});

	it('goes back to the currency of the account, the same figure typed or not', async () => {
		await rate('0.25', 'KWD');
		await change(abroad());
		const [{ id }] = (await readPositions(userId, accountId)).positions;
		await change(add({ id, price: '100', currency: 'EUR' }));
		expect(await held()).toMatchObject({ price: '100', quotedPrice: null, quotedCurrency: null });
	});

	it('writes nothing without a rate, or in a currency that is none', async () => {
		await rate('0.25', 'KWD', otherUserId);
		expect(await refusal(change(abroad()))).toBe(400);
		expect(await refusal(change(abroad({ currency: 'NOPE' })))).toBe(400);
		expect((await stored()).positions).toBe(0);
	});

	it('is one change, sent twice', async () => {
		await rate('0.25', 'KWD');
		const seen = await seenNow();
		await change(abroad(), '500', seen);
		await change(abroad(), '500', seen);
		// The rate of the second one is not the first's: it is still the same form.
		await rate('0.5', 'KWD');
		await change(abroad(), '500', seen, '450000');
		expect(await stored()).toMatchObject({ balance: 450_000, positions: 1 });
	});

	it('writes no other balance than the one the window showed', async () => {
		await rate('0.25', 'KWD');
		expect(await refusal(change(abroad(), '500', undefined, ''))).toBe(409);
		expect(await refusal(change(abroad(), '500', undefined, '250000'))).toBe(409);
		expect((await stored()).positions).toBe(0);
		await change(abroad(), '500', undefined, '450000');
		expect((await stored()).balance).toBe(450_000);
	});

	it('takes the rate of today for the same price when asked', async () => {
		await rate('0.25', 'KWD');
		await change(abroad());
		const [{ id }] = (await readPositions(userId, accountId)).positions;
		await rate('0.5', 'KWD');
		await change(abroad({ id, reprice: true }));
		expect(await held()).toMatchObject({ price: '200', quotedPrice: '100' });
	});

	it('names the currency that has no rate, and never asks the network to save', async () => {
		const asked = vi.spyOn(globalThis, 'fetch');
		const why = async (over: object) =>
			change(abroad(over)).then(
				() => 'accepted',
				(caught) => caught.body.message
			);
		expect(await why({})).toBe(m.positions_error_rate({ currency: 'KWD' }));
		expect(await why({ currency: 'nope' })).toBe(m.money_error_currency_not_listed());
		await prisma.netWorthAccount.update({
			where: { id: accountId },
			data: { currency: 'TWD', exponent: 2 }
		});
		expect(await why({ currency: 'EUR' })).toBe(m.positions_error_rate({ currency: 'TWD' }));
		expect(asked).not.toHaveBeenCalled();
		asked.mockRestore();
	});

	it('makes a window opened before the currency changed out of date', async () => {
		await rate('0.25', 'KWD');
		await change(abroad());
		const seen = await seenNow();
		await prisma.investmentPosition.updateMany({
			where: { accountId },
			data: { quotedCurrency: 'BHD' }
		});
		const [{ id }] = (await readPositions(userId, accountId)).positions;
		expect(
			await refusal(change({ kind: 'prices', prices: [{ id, price: '101' }] }, '500', seen))
		).toBe(409);
	});

	it('hands the page the rates its windows need', async () => {
		await rate('0.25', 'KWD');
		await change(abroad());
		const { exchanges, positions } = await readPositions(userId, accountId);
		expect(exchanges).toEqual({ KWD: { from: '0.25', to: '1' } });
		expect(positions[0]).toMatchObject({ quotedPrice: '100', quotedCurrency: 'KWD' });
	});

	it('comes back from a backup, and leaves no key without one', async () => {
		await rate('0.25', 'KWD');
		await change(abroad());
		await change(add({ name: 'Bonds' }));
		const file = await exported();
		const [quoted, plain] = file.netWorthAccounts[0].positions;
		expect(quoted).toMatchObject({ quotedPrice: '100', quotedCurrency: 'KWD' });
		expect(Object.keys(plain)).not.toContain('quotedPrice');
		const refused = (over: object) => {
			const changed = structuredClone(file);
			Object.assign(changed.netWorthAccounts[0].positions[0], over);
			return !parseBackupExport(changed).success;
		};
		expect(refused({})).toBe(false);
		expect(refused({ quotedCurrency: undefined })).toBe(true);
		expect(refused({ quotedPrice: undefined })).toBe(true);
		expect(refused({ quotedCurrency: 'EUR' })).toBe(true);
		expect(refused({ quotedCurrency: 'NOPE' })).toBe(true);
		expect(refused({ quotedPrice: '1e3' })).toBe(true);
	});
});

describe('the code a price is read by', () => {
	const cw8 = { source: 'yahoo', code: 'CW8.PA', day: '2026-01-05' } as const;
	const held = () =>
		prisma.investmentPosition.findFirstOrThrow({
			where: { accountId },
			select: { priceSource: true, priceCode: true, priceIssue: true, pricedOn: true, price: true }
		});
	const id = async () => (await readPositions(userId, accountId)).positions[0].id;

	it('is stored with the day the price was traded', async () => {
		await change(add({ found: cw8 }));
		expect({ ...(await held()) }).toMatchObject({
			priceSource: 'yahoo',
			priceCode: 'CW8.PA',
			priceIssue: null,
			pricedOn: '2026-01-05',
			price: '50'
		});
	});

	it('is never dated later than today', async () => {
		await change(add({ found: { ...cw8, day: '2999-01-01' } }));
		expect((await held()).pricedOn).toBe(new Date().toISOString().slice(0, 10));
	});

	it('is given alone to a position typed before, and taken back alone', async () => {
		await change(add());
		const position = await id();
		await change(add({ id: position, found: cw8 }));
		expect(await held()).toMatchObject({ priceCode: 'CW8.PA', price: '50' });
		await change(add({ id: position, found: 'none' }));
		expect(await held()).toMatchObject({ priceSource: null, priceCode: null, price: '50' });
	});

	it('stays when a form says nothing of it, and its warning goes with a price taken again', async () => {
		await change(add({ found: cw8 }));
		await prisma.investmentPosition.updateMany({
			where: { accountId },
			data: { priceIssue: 'jump' }
		});
		const position = await id();
		await change(add({ id: position, name: 'World' }));
		expect(await held()).toMatchObject({ priceCode: 'CW8.PA', priceIssue: 'jump' });
		await change(add({ id: position, name: 'World', price: '90', found: cw8 }));
		expect(await held()).toMatchObject({ priceCode: 'CW8.PA', priceIssue: null, price: '90' });
	});

	it('sent twice, makes one position', async () => {
		const seen = await seenNow();
		await change(add({ found: cw8 }), '500', seen);
		await change(add({ found: cw8 }), '500', seen);
		expect((await stored()).positions).toBe(1);
	});

	it.each([
		{ ...cw8, code: 'my savings' },
		{ ...cw8, code: 'FR7630006000011234567890189' },
		{ ...cw8, day: 'yesterday' },
		{ ...cw8, source: 'other' as 'yahoo' }
	])('refuses %o', async (found) => {
		expect(await refusal(change(add({ found })))).toBe(400);
		expect((await stored()).positions).toBe(0);
	});
});
