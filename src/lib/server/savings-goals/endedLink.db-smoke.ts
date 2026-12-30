import { afterAll, expect, it } from 'vitest';
import { prisma } from '$lib/server/db';
import {
	createNetWorthAccount,
	deleteNetWorthAccount,
	updateNetWorthAccount
} from '$lib/server/net-worth/service';
import {
	createSavingsGoal,
	readSavingsGoalHistory,
	readSavingsGoals,
	viewSavingsGoals
} from './service';

/**
 * #1836: an account that becomes a debt stops feeding the goal that follows it, as a deleted one
 * does. Goals saved before that rule hold what is owed, and get their last savings back.
 */

if (!process.env.DATABASE_URL) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL (and DATABASE_PROVIDER for a server ' +
			'engine) to a throwaway database explicitly. It refuses to fall back to the default local ' +
			'SQLite file.'
	);
}

if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error(
		'DATABASE_URL points at dev.db, the default local development database. Point it at a ' +
			'throwaway database instead.'
	);
}

const users: string[] = [];
afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: { in: users } } });
	await prisma.$disconnect();
});

/** A goal of 5,000 that follows a savings account of 900. */
async function followingGoal() {
	const { id: userId } = await prisma.user.create({
		data: { email: `goal-link-${crypto.randomUUID()}@example.com`, passwordHash: 'unused' }
	});
	users.push(userId);
	const { id: accountId } = await createNetWorthAccount(userId, {
		name: 'Pot',
		type: 'savings',
		balance: '900'
	});
	const { id } = await createSavingsGoal(userId, {
		name: 'Trip',
		targetAmount: '5000',
		trackingMode: 'linked',
		netWorthAccountId: accountId
	});
	const become = (type: string, balance: string) =>
		updateNetWorthAccount(userId, accountId, { name: 'Pot', type, balance });
	return { userId, accountId, id, become };
}

const stored = (id: string) => prisma.savingsGoal.findUniqueOrThrow({ where: { id } });

it.each(['debt', 'real_estate', 'other'])(
	'keeps the last savings when the account becomes %s',
	async (type) => {
		const { userId, id, become } = await followingGoal();
		await become(type, '12000');

		const [goal] = await readSavingsGoals(userId);
		expect(goal).toMatchObject({
			currentAmountCents: 90_000,
			status: 'in_progress',
			reachedAt: null,
			linkedAccount: null,
			linkStale: true,
			retypedAccountName: 'Pot'
		});
		expect(await stored(id)).toMatchObject({ currentAmountCents: 90_000, reachedAt: null });
	}
);

it('keeps the balance of the day of the change, not the one a page last stored', async () => {
	const { userId, become } = await followingGoal();
	await become('savings', '1100');
	await become('debt', '12000');
	expect((await readSavingsGoals(userId))[0].currentAmountCents).toBe(110_000);
});

it('draws no debt in the history of the goal', async () => {
	const { userId, id, become } = await followingGoal();
	await become('debt', '12000');
	const history = await readSavingsGoalHistory(userId, id);
	expect(history.map(({ balanceCents }) => balanceCents)).toEqual([90_000]);
});

it('follows the account again once it is a savings account again', async () => {
	const { userId, become } = await followingGoal();
	await become('debt', '12000');
	await become('savings', '950');
	expect((await readSavingsGoals(userId))[0]).toMatchObject({
		currentAmountCents: 95_000,
		linkStale: false,
		retypedAccountName: null,
		linkedAccount: { name: 'Pot' }
	});
});

it('keeps the last savings when the account is deleted while a debt', async () => {
	const { userId, accountId, id, become } = await followingGoal();
	await become('debt', '12000');
	await deleteNetWorthAccount(userId, accountId);
	// Before a page reads it, which would repair it.
	expect(await stored(id)).toMatchObject({ currentAmountCents: 90_000 });
	expect((await readSavingsGoals(userId))[0]).toMatchObject({
		currentAmountCents: 90_000,
		linkStale: true,
		retypedAccountName: null
	});
	expect(await stored(id)).toMatchObject({ currentAmountCents: 90_000 });
});

/** What a page stored before #1836: the amount owed, and a target reached by it. */
const falsified = (id: string, reachedAt: Date) =>
	prisma.savingsGoal.update({
		where: { id },
		data: { currentAmountCents: 1_200_000n, reachedAt, reachedBannerDismissedAt: reachedAt }
	});

it.each([false, true])(
	'gives a goal that stored a debt its savings back, and its target to reach (deleted: %s)',
	async (deleted) => {
		const { userId, accountId, id, become } = await followingGoal();
		await become('debt', '12000');
		if (deleted) await deleteNetWorthAccount(userId, accountId);
		await falsified(id, new Date());

		const [goal] = await readSavingsGoals(userId);
		expect(goal).toMatchObject({ currentAmountCents: 90_000, reachedAt: null });
		expect(await stored(id)).toMatchObject({
			currentAmountCents: 90_000,
			reachedAt: null,
			reachedBannerDismissedAt: null
		});
	}
);

it('takes back a target reached by a debt once the account is savings again', async () => {
	const { userId, id, become } = await followingGoal();
	await become('debt', '12000');
	await falsified(id, new Date());
	await become('savings', '950');
	expect((await readSavingsGoals(userId))[0]).toMatchObject({
		currentAmountCents: 95_000,
		reachedAt: null
	});
	expect(await stored(id)).toMatchObject({ reachedAt: null, reachedBannerDismissedAt: null });
});

it('keeps a target truly reached when the balance goes down afterwards', async () => {
	const { userId, id, become } = await followingGoal();
	const reachedAt = new Date();
	await prisma.savingsGoal.update({ where: { id }, data: { reachedAt } });
	await become('savings', '100');
	expect((await readSavingsGoals(userId))[0].reachedAt).toBe(reachedAt.toISOString());
});

it('keeps the day a target was truly reached, before the account became a debt', async () => {
	const { userId, id, become } = await followingGoal();
	const reachedAt = new Date(Date.now() - 86_400_000);
	await become('debt', '12000');
	await falsified(id, reachedAt);
	await readSavingsGoals(userId);
	expect(await stored(id)).toMatchObject({ currentAmountCents: 90_000, reachedAt });
});

it('writes nothing when it is only read, as for the API', async () => {
	const { userId, id, become } = await followingGoal();
	await become('debt', '12000');
	await falsified(id, new Date());
	const [{ record }] = await viewSavingsGoals(userId);
	expect(record.currentAmountCents).toBe(90_000);
	expect(await stored(id)).toMatchObject({ currentAmountCents: 1_200_000 });
});
