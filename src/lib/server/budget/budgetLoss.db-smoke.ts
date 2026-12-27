import { env } from '$env/dynamic/private';
import { afterAll, describe, expect, it } from 'vitest';
import * as m from '$lib/paraglide/messages';
import { prisma } from '$lib/server/db';
import { setBaseCurrency } from '$lib/server/money/totalsCurrency';
import { actions as budgetActions } from '../../../routes/budgets/+page.server';
import {
	actions as categoryActions,
	load as categoriesLoad
} from '../../../routes/categories/+page.server';
import { requestEvent } from '$lib/testing/requestEvent';

/**
 * #1561 and #1562: a budget is never replaced, merged or deleted without the member being told.
 * Driven through the routes' own actions, against a real engine: the unique key is what refuses.
 *
 * See vitest.db.config.ts for how to run this.
 */

// The routes write a security line, keyed on this secret.
env.RATE_LIMIT_HASH_SECRET = 'a9'.repeat(32);

if (!process.env.DATABASE_URL) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL (and DATABASE_PROVIDER for a ' +
			'server engine) to a throwaway database explicitly.'
	);
}
if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('DATABASE_URL points at dev.db. Point it at a throwaway database instead.');
}

const createdUserIds: string[] = [];

afterAll(async () => {
	if (createdUserIds.length > 0) {
		await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
	}
});

async function newMember(): Promise<string> {
	const user = await prisma.user.create({
		data: { email: `budget-loss-${crypto.randomUUID()}@example.test`, passwordHash: 'x' }
	});
	createdUserIds.push(user.id);
	return user.id;
}

type Answer = {
	status?: number;
	data?: { error?: string; existingBudgetId?: string };
	success?: string;
};

async function post(
	action: unknown,
	userId: string,
	fields: Record<string, string>
): Promise<Answer> {
	const body = new FormData();
	for (const [key, value] of Object.entries(fields)) body.set(key, value);
	const event = requestEvent({
		locals: { user: { id: userId } },
		request: new Request('http://localhost/', { method: 'POST', body })
	});
	return (await (action as (event: unknown) => Promise<unknown>)(event)) as Answer;
}

const create = (userId: string, category: string, amount: string, carry = 'false') =>
	post(budgetActions.create, userId, { category, amount, carry });

/** Every budget of the member, the start of its carry included. */
async function stored(userId: string) {
	const rows = await prisma.monthlyBudget.findMany({
		where: { userId },
		orderBy: { categoryName: 'asc' }
	});
	return rows.map((row) => [
		row.categoryName,
		Number(row.amountCents),
		row.currency,
		row.carryFromMonth
	]);
}

const idOf = async (userId: string, categoryName: string) =>
	(await prisma.monthlyBudget.findFirstOrThrow({ where: { userId, categoryName } })).id;

const THIS_MONTH = new Date().toISOString().slice(0, 7);

describe('#1561 « New budget » on a category that has one', () => {
	it('is refused, names the budget, and leaves its limit and its carry alone', async () => {
		const userId = await newMember();
		await create(userId, 'Courses', '300', 'true');

		// Another spelling: the folded name is the key, so this is the same category.
		const answer = await create(userId, 'courses', '77');

		expect(answer.status).toBe(409);
		expect(answer.data).toEqual({
			error: m.budgets_error_exists({ name: 'courses' }),
			existingBudgetId: await idOf(userId, 'Courses')
		});
		expect(await stored(userId)).toEqual([['Courses', 30_000, 'EUR', THIS_MONTH]]);
	});

	it('is refused across currencies: a budget kept in an old base is not overwritten', async () => {
		const userId = await newMember();
		await setBaseCurrency(userId, 'USD');
		await create(userId, 'Courses', '77');
		await setBaseCurrency(userId, 'EUR');

		const answer = await create(userId, 'Courses', '88');

		expect(answer.data?.error).toBe(m.budgets_error_exists({ name: 'Courses' }));
		expect(await stored(userId)).toEqual([['Courses', 7_700, 'USD', null]]);
	});

	it("does not see another member's budget", async () => {
		const [first, second] = [await newMember(), await newMember()];
		await create(first, 'Courses', '300');

		expect((await create(second, 'Courses', '77')).success).toBe(m.budgets_success_created());
	});
});

describe('#1561 editing a budget onto a category that has one', () => {
	it('is refused, and both budgets stay as they were', async () => {
		const userId = await newMember();
		await create(userId, 'Courses', '300', 'true');
		await create(userId, 'Loisirs', '50');

		const answer = await post(budgetActions.update, userId, {
			id: await idOf(userId, 'Loisirs'),
			category: 'Courses',
			amount: '50',
			carry: 'false'
		});

		expect(answer.status).toBe(409);
		expect(answer.data?.existingBudgetId).toBe(await idOf(userId, 'Courses'));
		expect(await stored(userId)).toEqual([
			['Courses', 30_000, 'EUR', THIS_MONTH],
			['Loisirs', 5_000, 'EUR', null]
		]);
	});

	it('moves to a free category, as the same row', async () => {
		const userId = await newMember();
		await create(userId, 'Loisirs', '50');
		const id = await idOf(userId, 'Loisirs');

		await post(budgetActions.update, userId, {
			id,
			category: 'Maison',
			amount: '60',
			carry: 'false'
		});

		expect(await stored(userId)).toEqual([['Maison', 6_000, 'EUR', null]]);
		expect(await idOf(userId, 'Maison')).toBe(id);
	});
});

describe('#1562 deleting a category that has a budget', () => {
	it('the page knows it before, and the result says it after', async () => {
		const userId = await newMember();
		await create(userId, 'Courses', '300', 'true');
		await create(userId, 'Loisirs', '50');
		await prisma.monthlyBudget.deleteMany({ where: { userId, categoryName: 'Loisirs' } });

		const page = (await (categoriesLoad as (event: unknown) => Promise<unknown>)(
			requestEvent({
				locals: { user: { id: userId } }
			})
		)) as { categories: Array<{ id: string; name: string; hasBudget: boolean }> };
		expect(page.categories.map((row) => [row.name, row.hasBudget])).toEqual([
			['Courses', true],
			['Loisirs', false]
		]);

		const [courses, loisirs] = page.categories;
		const withBudget = await post(categoryActions.deleteCategory, userId, { id: courses.id });
		expect(withBudget.success).toBe(m.categories_success_deleted_with_budget());
		const without = await post(categoryActions.deleteCategory, userId, { id: loisirs.id });
		expect(without.success).toBe(m.categories_success_deleted());
	});

	it('says how many transactions left it, in the singular and in the plural', async () => {
		const userId = await newMember();
		await create(userId, 'Courses', '300');
		const account = await prisma.account.create({
			data: {
				userId,
				name: 'Compte',
				nameKey: 'compte',
				source: 'csv',
				currency: 'EUR',
				exponent: 2
			}
		});
		const category = await prisma.category.findFirstOrThrow({ where: { userId, name: 'Courses' } });
		await prisma.transaction.create({
			data: {
				userId,
				accountId: account.id,
				categoryId: category.id,
				date: new Date('2026-06-03T00:00:00.000Z'),
				label: 'PAIN',
				amountCents: 250,
				type: 'expense',
				source: 'csv',
				currency: 'EUR',
				exponent: 2
			}
		});

		const answer = await post(categoryActions.deleteCategory, userId, { id: category.id });

		expect(answer.success).toBe(
			`${m.categories_success_deleted_with_budget()} ${m.categories_success_detached_one({ count: 1 })}`
		);
		expect(m.categories_success_detached_many({ count: 2 })).not.toContain('(s)');
	});
});
