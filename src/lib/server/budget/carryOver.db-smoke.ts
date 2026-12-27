import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { describe, it, expect, beforeEach } from 'vitest';
import { prisma } from '$lib/server/db';
import { computeNameKey } from '$lib/server/naming/nameKey';
import {
	getCurrentMonth,
	readDashboardData,
	readMonthlyBudgets
} from '$lib/server/budget/dashboard';
import { actions } from '../../../routes/budgets/+page.server';
import { env } from '$env/dynamic/private';
import { requestEvent } from '$lib/testing/requestEvent';

// The actions write data events whose user pseudonym is keyed by this secret, and db-smoke's
// `$env` is an empty stub, so the secret is a fixture of the file.
env.RATE_LIMIT_HASH_SECRET ??= 'f6'.repeat(32);

if (!process.env.DATABASE_URL) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL (and DATABASE_PROVIDER for a server ' +
			'engine) to a throwaway database explicitly.'
	);
}
if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('DATABASE_URL points at dev.db. Point it at a throwaway database instead.');
}

/**
 * #1456 end to end: the carry is read from stored rows, through the readers every budget figure
 * uses (/budgets and the dashboard), scoped to the member, in the totals currency only.
 *
 * Each figure separates one break: 4_000 is the issue's own case (100 ceiling, 60 spent); a carry
 * read across users would fall to 0 because the other member overspent the same category name in
 * the same month; a carry read across currencies would fall to 0 because of the GBP row.
 */

function shiftMonth(month: string, delta: number): string {
	const [year, monthNumber] = month.split('-').map(Number);
	return new Date(Date.UTC(year, monthNumber - 1 + delta, 1)).toISOString().slice(0, 7);
}

const month = getCurrentMonth();
const previous = shiftMonth(month, -1);
const CATEGORY = `Carry ${crypto.randomUUID().slice(0, 8)}`;

let userId: string;
let locals: { user: { id: string; email: string; role: string } };

async function seedMember(spentLastMonthCents: number, carryFromMonth: string | null) {
	const user = await prisma.user.create({
		data: {
			email: `carry-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	});
	const account = await prisma.account.create({
		data: {
			...DEFAULT_DENOMINATION,
			userId: user.id,
			name: 'Main',
			nameKey: computeNameKey('Main')
		},
		select: { id: true }
	});
	const category = await prisma.category.create({
		data: { userId: user.id, name: CATEGORY, nameKey: computeNameKey(CATEGORY) },
		select: { id: true }
	});
	await prisma.monthlyBudget.create({
		data: {
			...DEFAULT_DENOMINATION,
			userId: user.id,
			categoryName: CATEGORY,
			categoryNameKey: computeNameKey(CATEGORY),
			amountCents: 10_000,
			carryFromMonth
		}
	});
	await prisma.transaction.create({
		data: {
			...DEFAULT_DENOMINATION,
			userId: user.id,
			accountId: account.id,
			categoryId: category.id,
			date: new Date(`${previous}-15T00:00:00.000Z`),
			label: 'Market',
			amountCents: -spentLastMonthCents,
			type: 'expense',
			source: 'manual'
		}
	});
	return { id: user.id, accountId: account.id, categoryId: category.id };
}

async function post(action: 'create' | 'update', fields: Record<string, string>) {
	const formData = new FormData();
	for (const [key, value] of Object.entries(fields)) formData.set(key, value);
	return actions[action](
		requestEvent({
			locals,
			request: new Request(`http://localhost/budgets?/${action}`, {
				method: 'POST',
				body: formData
			})
		})
	);
}

beforeEach(async () => {
	const member = await seedMember(6_000, previous);
	userId = member.id;
	locals = { user: { id: userId, email: 'carry@budgetpilot.invalid', role: 'USER' } };
	// Another member, same category name, same month, overspent: must not reach this member's carry.
	await seedMember(50_000, previous);
	// A GBP spend in the same category and month: outside the totals currency, never counted.
	const gbpAccount = await prisma.account.create({
		data: {
			currency: 'GBP',
			exponent: 2,
			userId,
			name: 'Pounds',
			nameKey: computeNameKey('Pounds')
		},
		select: { id: true }
	});
	const category = await prisma.category.findFirstOrThrow({ where: { userId, name: CATEGORY } });
	await prisma.transaction.create({
		data: {
			currency: 'GBP',
			exponent: 2,
			userId,
			accountId: gbpAccount.id,
			categoryId: category.id,
			date: new Date(`${previous}-16T00:00:00.000Z`),
			label: 'Abroad',
			amountCents: -50_000,
			type: 'expense',
			source: 'manual'
		}
	});
});

describe('carried balance read from stored rows (#1456)', () => {
	it('/budgets reads 40 carried on a 100 ceiling with 60 spent last month', async () => {
		const [budget] = await readMonthlyBudgets(userId);
		expect(budget.carriedCents).toBe(4_000);
	});

	it('the dashboard reads the same carry for the same month', async () => {
		const { budgets } = await readDashboardData(userId, month, { withCarry: true });
		expect(budgets).toEqual([{ category: CATEGORY, limitCents: 10_000, carriedCents: 4_000 }]);
	});

	it('carries nothing when the box is off', async () => {
		await prisma.monthlyBudget.updateMany({ where: { userId }, data: { carryFromMonth: null } });
		const [budget] = await readMonthlyBudgets(userId);
		expect(budget.carriedCents).toBe(0);
	});
});

describe('the checkbox writes the start month (#1456)', () => {
	it('ticking on create stamps the current month', async () => {
		await prisma.monthlyBudget.deleteMany({ where: { userId } });
		await post('create', { category: CATEGORY, amount: '100', carry: 'true' });
		const row = await prisma.monthlyBudget.findFirstOrThrow({ where: { userId } });
		expect(row.carryFromMonth).toBe(month);
	});

	it('saving a ticked budget unchanged keeps the month it was ticked in', async () => {
		const row = await prisma.monthlyBudget.findFirstOrThrow({ where: { userId } });
		await post('update', { id: row.id, category: CATEGORY, amount: '100', carry: 'true' });
		const after = await prisma.monthlyBudget.findFirstOrThrow({ where: { userId } });
		expect(after.carryFromMonth).toBe(previous);
	});

	it('a new limit restarts the carry now, so past months are not reread at it', async () => {
		const row = await prisma.monthlyBudget.findFirstOrThrow({ where: { userId } });
		await post('update', { id: row.id, category: CATEGORY, amount: '500', carry: 'true' });
		const after = await prisma.monthlyBudget.findFirstOrThrow({ where: { userId } });
		expect(after.carryFromMonth).toBe(month);
		expect(Number(after.amountCents)).toBe(50_000);
		const [budget] = await readMonthlyBudgets(userId);
		expect(budget.carriedCents).toBe(0);
	});

	it('a limit saved in another currency restarts the carry, even at the same integer', async () => {
		await prisma.monthlyBudget.updateMany({ where: { userId }, data: { currency: 'GBP' } });
		const row = await prisma.monthlyBudget.findFirstOrThrow({ where: { userId } });
		await post('update', { id: row.id, category: CATEGORY, amount: '100', carry: 'true' });
		const after = await prisma.monthlyBudget.findFirstOrThrow({ where: { userId } });
		expect(after.currency).toBe(DEFAULT_DENOMINATION.currency);
		expect(after.carryFromMonth).toBe(month);
	});

	it('a save that posts no answer keeps the stored month', async () => {
		const row = await prisma.monthlyBudget.findFirstOrThrow({ where: { userId } });
		const answer = await post('update', { id: row.id, category: CATEGORY, amount: '100' });
		expect(answer).toHaveProperty('success');
		const after = await prisma.monthlyBudget.findFirstOrThrow({ where: { userId } });
		expect(after.carryFromMonth).toBe(previous);
	});

	it('unticking clears the month', async () => {
		const row = await prisma.monthlyBudget.findFirstOrThrow({ where: { userId } });
		await post('update', { id: row.id, category: CATEGORY, amount: '100', carry: 'false' });
		const after = await prisma.monthlyBudget.findFirstOrThrow({ where: { userId } });
		expect(after.carryFromMonth).toBeNull();
	});

	it('refuses a carry value outside the allow list, and writes nothing', async () => {
		const row = await prisma.monthlyBudget.findFirstOrThrow({ where: { userId } });
		const result = await post('update', {
			id: row.id,
			category: CATEGORY,
			amount: '1',
			carry: 'yes'
		});
		expect(result).toMatchObject({ status: 400 });
		const after = await prisma.monthlyBudget.findFirstOrThrow({ where: { userId } });
		expect(after.carryFromMonth).toBe(previous);
		expect(Number(after.amountCents)).toBe(10_000);
	});
});

describe('the carry stays bounded (#1456, security review)', () => {
	it('carries nothing into a month that has not begun, however far a range names it', async () => {
		const { budgets } = await readDashboardData(userId, '9999-12', { withCarry: true });
		expect(budgets.map((budget) => budget.carriedCents)).toEqual([0]);
	});

	it('ignores a stored start outside the storable years rather than reading from year 1', async () => {
		await prisma.monthlyBudget.updateMany({
			where: { userId },
			data: { carryFromMonth: '0001-01' }
		});
		const [budget] = await readMonthlyBudgets(userId);
		expect(budget.carriedCents).toBe(0);
	});
});
