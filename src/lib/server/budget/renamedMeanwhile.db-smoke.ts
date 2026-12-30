import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { env } from '$env/dynamic/private';
import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { restoreMissingDefaultCategories } from '$lib/server/categories/defaults';
import { deleteCategoryWithin, renameCategoryWithin } from '$lib/server/categories/service';
import { resolveCategoryByName } from '$lib/server/categories/resolve';
import { lockMember } from '$lib/server/database/lockMember';
import { prisma } from '$lib/server/db';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { requestEvent } from '$lib/testing/requestEvent';
import { actions } from '../../../routes/categories/+page.server';
import { saveBudget, updateBudget } from './dashboard';

/**
 * #1837: budgets and natures hold their category by name. A rename that commits between the read of
 * the category and the write left them on a name no category has, where a budget shows 0 spent.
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

// A nature refused for its category writes a line, which hashes the member.
env.RATE_LIMIT_HASH_SECRET = 'a9'.repeat(32);

const users: string[] = [];
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: { in: users } } });
	await prisma.$disconnect();
});

async function member() {
	const { id: userId } = await prisma.user.create({
		data: { email: `renamed-${crypto.randomUUID()}@example.com`, passwordHash: 'unused' }
	});
	users.push(userId);
	const { id: categoryId } = await resolveCategoryByName(userId, 'Courses');
	return { userId, categoryId };
}
type Member = Awaited<ReturnType<typeof member>>;

const budgetOf = (userId: string, categoryName: string) =>
	prisma.monthlyBudget.create({
		data: {
			...DEFAULT_DENOMINATION,
			userId,
			categoryName,
			categoryNameKey: computeNameKey(categoryName),
			amountCents: 10_000n
		}
	});

const rename = ({ userId, categoryId }: Member, tx: Parameters<typeof renameCategoryWithin>[0]) =>
	renameCategoryWithin(tx, userId, categoryId, 'Groceries');

/** Each write of the page that stores the name of « Courses ». */
const WRITES: Record<string, (who: Member) => Promise<unknown>> = {
	saveBudget: ({ userId }) => saveBudget(userId, { category: 'Courses', limit: '250' }),
	/** Moves another budget onto it. */
	updateBudget: async ({ userId }) => {
		const { id } = await prisma.monthlyBudget.findFirstOrThrow({ where: { userId } });
		return updateBudget(userId, id, { category: 'Courses', limit: '250' });
	},
	updateNature: ({ userId }) => {
		const body = new FormData();
		body.set('categoryName', 'Courses');
		body.set('nature', 'transfer');
		return Promise.resolve(
			actions.updateNature!(
				requestEvent({
					locals: { user: { id: userId } } as App.Locals,
					request: new Request('http://localhost/categories', { method: 'POST', body })
				}) as never
			)
		);
	}
};

/** The names stored by budgets and natures, and those of them that no category has. */
async function names(userId: string) {
	const [budgets, natures, categories] = await Promise.all([
		prisma.monthlyBudget.findMany({ where: { userId } }),
		prisma.categoryNatureMapping.findMany({ where: { userId } }),
		prisma.category.findMany({ where: { userId } })
	]);
	const stored = [...budgets, ...natures];
	for (const row of stored) expect(row.categoryNameKey).toBe(computeNameKey(row.categoryName));
	const keys = new Set(categories.map(({ nameKey }) => nameKey));
	return {
		stored: stored.map(({ categoryName }) => categoryName),
		orphans: stored.filter(({ categoryNameKey }) => !keys.has(categoryNameKey!)).length
	};
}

/** Runs `change` once the write has found its category, before it stores anything. */
function onceFound(change: () => Promise<unknown>) {
	for (const method of ['upsert', 'findFirst'] as const) {
		const real = prisma.category[method].bind(prisma.category) as (q: never) => Promise<unknown>;
		vi.spyOn(prisma.category, method).mockImplementationOnce(((query: never) =>
			real(query).then(async (found) => {
				vi.restoreAllMocks();
				await change();
				return found;
			})) as never);
	}
}

/** Holds the member as a rename does, not committed yet when the write starts. */
async function whileRenaming(who: Member, write: () => Promise<unknown>) {
	let writing: Promise<unknown> | undefined;
	await prisma.$transaction(async (tx) => {
		await lockMember(tx, who.userId);
		await rename(who, tx);
		writing = write();
		writing.catch(() => undefined);
		await new Promise((resolve) => setTimeout(resolve, 400));
	});
	return writing;
}

describe.each(Object.keys(WRITES))('%s', (name) => {
	const write = WRITES[name];
	const start = async () => {
		const who = await member();
		if (name === 'updateBudget') {
			await resolveCategoryByName(who.userId, 'Rent');
			await budgetOf(who.userId, 'Rent');
		}
		return who;
	};

	it('follows a category renamed since it was found', async () => {
		const who = await start();
		onceFound(() => prisma.$transaction((tx) => rename(who, tx)));
		await write(who);
		expect(await names(who.userId)).toEqual({ stored: ['Groceries'], orphans: 0 });
	});

	it('waits for a rename that is not committed', async () => {
		const who = await start();
		await whileRenaming(who, () => write(who));
		const { stored, orphans } = await names(who.userId);
		expect(orphans).toBe(0);
		expect(stored).toHaveLength(name === 'updateNature' && stored.length === 0 ? 0 : 1);
	});

	it('stores nothing on a category deleted since it was found', async () => {
		const who = await start();
		const { id: fallback } = await resolveCategoryByName(who.userId, 'Fallback');
		onceFound(() =>
			prisma.$transaction((tx) => deleteCategoryWithin(tx, who.userId, who.categoryId, fallback))
		);
		const answer = await write(who).catch((caught: unknown) => caught);
		expect(answer).toMatchObject({ status: 404 });
		const kept = name === 'updateBudget' ? ['Rent'] : [];
		expect(await names(who.userId)).toEqual({ stored: kept, orphans: 0 });
	});
});

it('refuses a budget when the new name already has one, and names it', async () => {
	const who = await member();
	const taken = await budgetOf(who.userId, 'Groceries');
	onceFound(() => prisma.$transaction((tx) => rename(who, tx)));
	await expect(saveBudget(who.userId, { category: 'Courses', limit: '250' })).rejects.toMatchObject(
		{ budgetId: taken.id }
	);
	expect(await names(who.userId)).toEqual({ stored: ['Groceries'], orphans: 0 });
});

it('restores no default nature on a category renamed meanwhile', async () => {
	const { userId } = await member();
	await restoreMissingDefaultCategories(userId);
	const { id: categoryId } = await prisma.category.findFirstOrThrow({
		where: { userId, name: 'Loisirs' }
	});
	await prisma.categoryNatureMapping.deleteMany({ where: { userId, categoryName: 'Loisirs' } });
	await whileRenaming({ userId, categoryId }, () => restoreMissingDefaultCategories(userId));
	expect((await names(userId)).orphans).toBe(0);
});
