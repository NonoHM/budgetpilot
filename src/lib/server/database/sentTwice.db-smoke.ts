import { randomBytes } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { createManualTransaction } from '$lib/server/budget/dashboard';
import { prisma } from '$lib/server/db';
import { createSavingsGoal, deleteSavingsGoal } from '$lib/server/savings-goals/service';
import { sha256 } from './idempotency';

/**
 * #1750: a form whose answer was lost is sent again. The key written in it when it opened makes the
 * second one find what the first stored. Never judged on the content: two equal coffees are two.
 */

let userId = '';
let otherId = '';
beforeAll(async () => {
	const member = () =>
		prisma.user.create({
			data: { email: `sent-twice-${crypto.randomUUID()}@example.test`, passwordHash: 'x' }
		});
	[{ id: userId }, { id: otherId }] = [await member(), await member()];
});

const key = () => randomBytes(16).toString('hex');
const today = new Date().toISOString().slice(0, 10);
const COFFEE = { date: today, label: 'Coffee', amount: '-2.50', category: 'Going out' };
const TRIP = { name: 'Trip', targetAmount: '1000', trackingMode: 'manual', currentAmount: '10' };

const FORMS = [
	{
		name: 'a transaction',
		send: (member: string, key?: string, change = {}) =>
			createManualTransaction(member, { ...COFFEE, ...change }, key),
		change: { amount: '-3.50' },
		unreadable: { amount: 'abc' },
		count: (member: string) => prisma.transaction.count({ where: { userId: member } }),
		remove: async (member: string) => {
			await prisma.transaction.deleteMany({ where: { userId: member } });
		}
	},
	{
		name: 'a savings goal',
		send: (member: string, key?: string, change = {}) =>
			createSavingsGoal(member, { ...TRIP, ...change }, key),
		change: { targetAmount: '2000' },
		unreadable: { targetAmount: 'abc' },
		count: (member: string) =>
			prisma.savingsGoal.count({ where: { userId: member, deletedAt: null } }),
		remove: async (member: string) => {
			const goals = await prisma.savingsGoal.findMany({
				where: { userId: member, deletedAt: null }
			});
			for (const { id } of goals) await deleteSavingsGoal(member, id);
		}
	}
];

describe.each(FORMS)('$name', ({ send, change, unreadable, count, remove }) => {
	it('sent twice is stored once', async () => {
		const before = await count(userId);
		const same = key();
		expect(await send(userId, same)).toMatchObject({ added: true });
		expect(await send(userId, same)).toMatchObject({ added: false });
		expect((await count(userId)) - before).toBe(1);
	});

	it('sent four times at once is stored once', async () => {
		const before = await count(userId);
		const same = key();
		const sent = await Promise.all([1, 2, 3, 4].map(() => send(userId, same)));
		expect(sent.filter(({ added }) => added)).toHaveLength(1);
		expect((await count(userId)) - before).toBe(1);
	});

	it('equal in two forms, or sent by a page with no key, is stored each time', async () => {
		const before = await count(userId);
		await send(userId, key());
		await send(userId, key());
		await send(userId);
		await send(userId);
		expect((await count(userId)) - before).toBe(4);
	});

	it('sent again with other values is refused, and the first stays alone', async () => {
		const before = await count(userId);
		const same = key();
		await send(userId, same);
		await expect(send(userId, same, change)).rejects.toMatchObject({ status: 409 });
		expect((await count(userId)) - before).toBe(1);
	});

	it('refused for its values, then corrected, is stored', async () => {
		const before = await count(userId);
		const same = key();
		await expect(send(userId, same, unreadable)).rejects.toMatchObject({ status: 400 });
		await send(userId, same);
		expect((await count(userId)) - before).toBe(1);
	});

	it('sent again once deleted does not come back', async () => {
		const same = key();
		await send(userId, same);
		await remove(userId);
		await expect(send(userId, same)).rejects.toMatchObject({ status: 409 });
		expect(await count(userId)).toBe(0);
	});

	it('takes nothing from the key of another member', async () => {
		const before = [await count(userId), await count(otherId)];
		const same = key();
		await send(userId, same);
		expect(await send(otherId, same)).toMatchObject({ added: true });
		expect([await count(userId), await count(otherId)]).toEqual(before.map((n) => n + 1));
	});

	it('refuses a key that is not one of its own', async () => {
		const before = await count(userId);
		for (const wrong of ['x', `${key()}\n`, 'a'.repeat(300)]) {
			await expect(send(userId, wrong)).rejects.toMatchObject({ status: 400 });
		}
		expect(await count(userId)).toBe(before);
	});
});

it('a key already used through the API does not refuse a form', async () => {
	const same = key();
	await prisma.apiCreation.create({
		data: {
			userId,
			keyHash: sha256(same),
			requestHash: sha256('another request'),
			tokenName: 'script',
			createdAt: new Date()
		}
	});
	expect(await createManualTransaction(userId, COFFEE, same)).toMatchObject({ added: true });
});

it('the same key in two kinds of form is refused, never answered with the other one', async () => {
	const same = key();
	await createManualTransaction(userId, COFFEE, same);
	await expect(createSavingsGoal(userId, TRIP, same)).rejects.toMatchObject({ status: 409 });
});

it('sent again once its category was renamed, brings back no category', async () => {
	const same = key();
	const sent = { ...COFFEE, category: 'Soon renamed' };
	await createManualTransaction(userId, sent, same);
	await prisma.category.updateMany({
		where: { userId, name: 'Soon renamed' },
		data: { name: 'Renamed', nameKey: 'renamed' }
	});
	expect(await createManualTransaction(userId, sent, same)).toMatchObject({ added: false });
	expect(await prisma.category.count({ where: { userId, name: 'Soon renamed' } })).toBe(0);
});
