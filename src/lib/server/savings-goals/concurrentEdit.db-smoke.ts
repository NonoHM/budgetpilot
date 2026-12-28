import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { prisma } from '$lib/server/db';
import { readSavingsGoals, updateSavingsGoal } from './service';

/**
 * Showing the goals stores the linked balance and the day the target was reached. What the member
 * saves between that read and that write has to stay, on each engine.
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
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: { in: users } } });
	await prisma.$disconnect();
});

/** A goal linked to an account of 900, last stored at 100, with a target of 500. */
async function linkedGoal() {
	const { id: userId } = await prisma.user.create({
		data: { email: `goal-race-${crypto.randomUUID()}@example.com`, passwordHash: 'unused' }
	});
	users.push(userId);
	const { id: netWorthAccountId } = await prisma.netWorthAccount.create({
		data: {
			...DEFAULT_DENOMINATION,
			userId,
			name: 'Savings',
			type: 'savings',
			balanceCents: 90_000n
		}
	});
	const { id } = await prisma.savingsGoal.create({
		data: {
			...DEFAULT_DENOMINATION,
			userId,
			name: 'Trip',
			targetAmountCents: 50_000n,
			currentAmountCents: 10_000n,
			netWorthAccountId
		}
	});
	return { userId, id };
}

const stored = (id: string) => prisma.savingsGoal.findUnique({ where: { id } });

/** Runs `change` once the goals are read, before anything is stored. */
function between(change: () => Promise<unknown>) {
	const findMany = prisma.savingsGoal.findMany.bind(prisma.savingsGoal);
	vi.spyOn(prisma.savingsGoal, 'findMany').mockImplementationOnce(((query: never) =>
		findMany(query).then(async (goals: unknown) => {
			await change();
			return goals;
		})) as never);
}

it('keeps what the member saved while the page was being read', async () => {
	const { userId, id } = await linkedGoal();
	between(() =>
		updateSavingsGoal(userId, id, {
			name: 'Trip',
			targetAmount: '5000',
			trackingMode: 'manual',
			currentAmount: '300'
		})
	);
	await readSavingsGoals(userId);
	expect(await stored(id)).toMatchObject({
		currentAmountCents: 30_000,
		netWorthAccountId: null,
		reachedAt: null
	});
});

it('shows the goals when one was erased while they were being read', async () => {
	const { userId, id } = await linkedGoal();
	between(() => prisma.savingsGoal.delete({ where: { id } }));
	await expect(readSavingsGoals(userId)).resolves.toHaveLength(1);
	expect(await stored(id)).toBeNull();
});

it('stores the balance and the day when nothing changed', async () => {
	const { userId, id } = await linkedGoal();
	await readSavingsGoals(userId);
	expect(await stored(id)).toMatchObject({
		currentAmountCents: 90_000,
		reachedAt: expect.any(Date)
	});
});
