import { env } from '$env/dynamic/private';
import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '$lib/server/db';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { manualCategoryUpdate } from '$lib/server/transactions/manualCategory';
import { actions } from '../../../routes/transactions/+page.server';
import { requestEvent } from '$lib/testing/requestEvent';

/**
 * #1521: « Always file <text> as <category>? » after a manual correction, driven through the
 * /transactions actions against a real engine. Every ownership claim is a where clause, and a
 * unit fake decides what the engine returns.
 */

env.RATE_LIMIT_HASH_SECRET ??= 'c3'.repeat(32);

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
		await prisma.transaction.deleteMany({ where: { userId: { in: createdUserIds } } });
		await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
	}
});

type Seed = {
	userId: string;
	accountId: string;
	uncategorizedId: string;
	locals: { user: { id: string; email: string; role: string } };
};

async function seed(): Promise<Seed> {
	const email = `rule-from-correction-${crypto.randomUUID()}@budgetpilot.invalid`;
	const { id: userId } = await prisma.user.create({
		data: { email, passwordHash: 'db-smoke-not-a-real-hash' },
		select: { id: true }
	});
	createdUserIds.push(userId);
	const [uncategorized] = await Promise.all(
		[UNCLASSIFIED_CATEGORY, 'Courses', 'Loisirs'].map((name) =>
			prisma.category.create({
				data: { userId, name, nameKey: computeNameKey(name) },
				select: { id: true }
			})
		)
	);
	const { id: accountId } = await prisma.account.create({
		data: {
			userId,
			name: 'Compte courant',
			nameKey: computeNameKey('Compte courant'),
			source: 'csv',
			currency: 'EUR',
			exponent: 2
		},
		select: { id: true }
	});
	return {
		userId,
		accountId,
		uncategorizedId: uncategorized.id,
		locals: { user: { id: userId, email, role: 'user' } }
	};
}

async function row(s: Seed, label: string, day = 20): Promise<string> {
	const created = await prisma.transaction.create({
		data: {
			...DEFAULT_DENOMINATION,
			userId: s.userId,
			accountId: s.accountId,
			categoryId: s.uncategorizedId,
			date: new Date(Date.UTC(2026, 2, day)),
			label,
			amountCents: BigInt(-1234),
			type: 'expense',
			source: 'csv'
		},
		select: { id: true }
	});
	return created.id;
}

type Outcome = { status?: number; data?: Record<string, unknown> } & Record<string, unknown>;

async function post(
	s: Seed,
	action: 'saveManualCategory' | 'createRuleFromCorrection' | 'applyRuleToPast',
	fields: [string, string][]
): Promise<Outcome> {
	const formData = new FormData();
	for (const [name, value] of fields) formData.append(name, value);
	return (await (actions[action] as (event: unknown) => unknown)(
		requestEvent({
			locals: s.locals,
			url: new URL('http://localhost/transactions'),
			request: new Request(`http://localhost/transactions?/${action}`, {
				method: 'POST',
				body: formData
			})
		})
	)) as Outcome;
}

async function pinOf(id: string) {
	return prisma.transaction.findUniqueOrThrow({
		where: { id },
		select: { manualCategory: true, manualCategorySource: true }
	});
}

describe('rule offered after a manual correction (#1521)', () => {
	it('offers the label words and the chosen category after a member correction', async () => {
		const s = await seed();
		const id = await row(s, 'CB CARREFOUR 12/03 PARIS');
		const result = await post(s, 'saveManualCategory', [
			['transactionId', id],
			['manualCategory', 'Courses']
		]);
		expect(result.ruleOffer).toEqual({
			transactionId: id,
			matchText: 'cb carrefour',
			category: 'Courses'
		});
	});

	it('offers nothing when the correction clears the category', async () => {
		const s = await seed();
		const id = await row(s, 'CB CARREFOUR 12/03 PARIS');
		const result = await post(s, 'saveManualCategory', [
			['transactionId', id],
			['manualCategory', '']
		]);
		expect(result.ruleOffer).toBeUndefined();
	});

	// The row was just pinned, so a matcher that honours pins sees no rule at all. Separates a check
	// run on the unpinned row from one run on the pinned row (contradiction pass, finding 3).
	it('offers nothing when an enabled rule already files this label, whatever its target', async () => {
		const s = await seed();
		await prisma.categoryRule.create({
			data: {
				userId: s.userId,
				name: 'Older',
				matchText: 'CARREFOUR',
				targetCategory: 'Loisirs',
				enabled: true
			}
		});
		const id = await row(s, 'CB CARREFOUR 12/03 PARIS');
		const result = await post(s, 'saveManualCategory', [
			['transactionId', id],
			['manualCategory', 'Courses']
		]);
		expect(result.ruleOffer).toBeUndefined();
	});

	// « VIR SEPA » filed both ways by the member is the generic key: the file proves two answers.
	it('offers nothing when the member filed rows with that text under two categories', async () => {
		const s = await seed();
		const earlier = await row(s, 'VIR SEPA 0042', 2);
		await prisma.transaction.update({
			where: { id: earlier },
			data: manualCategoryUpdate('Loisirs', 'member')
		});
		const id = await row(s, 'VIR SEPA 0043');
		const result = await post(s, 'saveManualCategory', [
			['transactionId', id],
			['manualCategory', 'Courses']
		]);
		expect(result.ruleOffer).toBeUndefined();
	});

	it('creates the rule from the stored row and counts only the past rows it would file', async () => {
		const s = await seed();
		const id = await row(s, 'CB CARREFOUR 12/03 PARIS');
		const pastA = await row(s, 'CB CARREFOUR 02/02 LYON', 2);
		const pastB = await row(s, 'cb carrefour 05/01', 1);
		const pinned = await row(s, 'CB CARREFOUR 09/01', 9);
		await prisma.transaction.update({
			where: { id: pinned },
			// An accepted proposal: pinned, so never refiled, and not a member choice, so it does not
			// make the text ambiguous.
			data: manualCategoryUpdate('Loisirs', 'acceptedSuggestion')
		});
		await row(s, 'CB CINEMA 03/03');
		await post(s, 'saveManualCategory', [
			['transactionId', id],
			['manualCategory', 'Courses']
		]);

		const created = await post(s, 'createRuleFromCorrection', [['transactionId', id]]);
		expect(created.pastCount).toBe(2);
		const rule = await prisma.categoryRule.findFirstOrThrow({
			where: { userId: s.userId, id: String(created.ruleId) },
			select: { matchText: true, targetCategory: true, enabled: true, isRegex: true }
		});
		expect(rule).toEqual({
			matchText: 'cb carrefour',
			targetCategory: 'Courses',
			enabled: true,
			isRegex: false
		});

		const applied = await post(s, 'applyRuleToPast', [['ruleId', String(created.ruleId)]]);
		expect(applied.appliedCount).toBe(2);
		expect(await pinOf(pastA)).toEqual({ manualCategory: 'Courses', manualCategorySource: 'rule' });
		expect(await pinOf(pastB)).toEqual({ manualCategory: 'Courses', manualCategorySource: 'rule' });
		expect(await pinOf(pinned)).toEqual({
			manualCategory: 'Loisirs',
			manualCategorySource: 'acceptedSuggestion'
		});
	});

	// The new rule is the newest, so an older rule still wins the rows it matches: those are not
	// counted, not written (contradiction pass, finding 9).
	it('leaves to an older rule the past rows that rule wins', async () => {
		const s = await seed();
		const id = await row(s, 'CB CARREFOUR MARKET 12/03');
		const past = await row(s, 'CB CARREFOUR MARKET 02/02', 2);
		const older = await row(s, 'CB CARREFOUR MARKET CINEMA', 3);
		await prisma.categoryRule.create({
			data: {
				userId: s.userId,
				name: 'Cinema',
				matchText: 'CINEMA',
				targetCategory: 'Loisirs',
				enabled: true
			}
		});
		await post(s, 'saveManualCategory', [
			['transactionId', id],
			['manualCategory', 'Courses']
		]);
		const created = await post(s, 'createRuleFromCorrection', [['transactionId', id]]);
		expect(created.pastCount).toBe(1);
		const applied = await post(s, 'applyRuleToPast', [['ruleId', String(created.ruleId)]]);
		expect(applied.appliedCount).toBe(1);
		expect((await pinOf(past)).manualCategory).toBe('Courses');
		expect((await pinOf(older)).manualCategory).toBeNull();
	});

	// A rule whose target is gone is paused at birth: the card would say « created » over a rule
	// that never fires (review of #1521).
	it('refuses to create a rule once its category is deleted', async () => {
		const s = await seed();
		const id = await row(s, 'CB CARREFOUR 12/03 PARIS');
		await post(s, 'saveManualCategory', [
			['transactionId', id],
			['manualCategory', 'Courses']
		]);
		await prisma.category.deleteMany({
			where: { userId: s.userId, nameKey: computeNameKey('Courses') }
		});
		const created = await post(s, 'createRuleFromCorrection', [['transactionId', id]]);
		expect(created.status).toBe(409);
		expect(await prisma.categoryRule.count({ where: { userId: s.userId } })).toBe(0);
	});

	it('refuses to create a rule from a row the member did not correct', async () => {
		const s = await seed();
		const id = await row(s, 'CB CARREFOUR 12/03 PARIS');
		const created = await post(s, 'createRuleFromCorrection', [['transactionId', id]]);
		expect(created.status).toBe(409);
		expect(await prisma.categoryRule.count({ where: { userId: s.userId } })).toBe(0);
	});

	it("refuses another member's row and another member's rule as not found", async () => {
		const owner = await seed();
		const intruder = await seed();
		const id = await row(owner, 'CB CARREFOUR 12/03 PARIS');
		const past = await row(owner, 'CB CARREFOUR 02/02', 2);
		await post(owner, 'saveManualCategory', [
			['transactionId', id],
			['manualCategory', 'Courses']
		]);

		const stolen = await post(intruder, 'createRuleFromCorrection', [['transactionId', id]]);
		expect(stolen.status).toBe(404);
		expect(await prisma.categoryRule.count({ where: { userId: intruder.userId } })).toBe(0);

		const created = await post(owner, 'createRuleFromCorrection', [['transactionId', id]]);
		const applied = await post(intruder, 'applyRuleToPast', [['ruleId', String(created.ruleId)]]);
		expect(applied.status).toBe(404);
		expect((await pinOf(past)).manualCategory).toBeNull();
	});
});
