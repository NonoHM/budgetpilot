import { env } from '$env/dynamic/private';
import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '$lib/server/db';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { manualCategoryUpdate } from '$lib/server/transactions/manualCategory';
import { actions, load } from '../../../routes/rules/+page.server';
import { requestEvent } from '$lib/testing/requestEvent';

/**
 * #1521 part 2: rules suggested on /rules from the member's corrections, driven through the /rules
 * load and actions against a real engine. Every ownership claim is a where clause.
 */

env.RATE_LIMIT_HASH_SECRET ??= 'c4'.repeat(32);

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
	const email = `rule-suggestions-${crypto.randomUUID()}@budgetpilot.invalid`;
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

async function row(s: Seed, label: string, filedAs?: string, day = 20): Promise<string> {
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
			source: 'csv',
			...(filedAs ? manualCategoryUpdate(filedAs, 'member') : {})
		},
		select: { id: true }
	});
	return created.id;
}

/** Two member corrections to « Courses » and two open rows: one suggestion of count 2. */
async function habit(s: Seed): Promise<string[]> {
	await row(s, 'CB CARREFOUR 12/03 PARIS', 'Courses', 12);
	await row(s, 'CB CARREFOUR 02/03 LYON', 'Courses', 2);
	return [
		await row(s, 'CB CARREFOUR 01/02', undefined, 1),
		await row(s, 'cb carrefour 05/01', undefined, 5)
	];
}

type Outcome = { status?: number; data?: Record<string, unknown> } & Record<string, unknown>;

async function post(
	s: Seed,
	action: 'acceptSuggestion' | 'dismissSuggestion',
	matchText: string
): Promise<Outcome> {
	const formData = new FormData();
	formData.append('matchText', matchText);
	return (await (actions[action] as (event: unknown) => unknown)(
		requestEvent({
			locals: s.locals,
			url: new URL('http://localhost/rules'),
			request: new Request(`http://localhost/rules?/${action}`, { method: 'POST', body: formData })
		})
	)) as Outcome;
}

async function suggestionsOf(s: Seed) {
	const data = (await (load as (event: unknown) => unknown)(
		requestEvent({
			locals: s.locals,
			url: new URL('http://localhost/rules')
		})
	)) as { suggestions: { matchText: string; category: string; count: number }[] };
	return data.suggestions;
}

async function pinOf(id: string) {
	return prisma.transaction.findUniqueOrThrow({
		where: { id },
		select: { manualCategory: true, manualCategorySource: true }
	});
}

describe('rules suggested on /rules (#1521)', () => {
	it('suggests a habit, and accepting it writes exactly the rows it counted', async () => {
		const s = await seed();
		const open = await habit(s);
		await row(s, 'CB CINEMA 03/03');
		expect(await suggestionsOf(s)).toEqual([
			{
				matchText: 'cb carrefour',
				category: 'Courses',
				categoryKey: computeNameKey('Courses'),
				count: 2
			}
		]);

		const accepted = await post(s, 'acceptSuggestion', 'cb carrefour');
		expect(accepted.appliedCount).toBe(2);
		for (const id of open)
			expect(await pinOf(id)).toEqual({ manualCategory: 'Courses', manualCategorySource: 'rule' });
		const rules = await prisma.categoryRule.findMany({
			where: { userId: s.userId },
			select: { matchText: true, targetCategory: true, enabled: true, isRegex: true }
		});
		expect(rules).toEqual([
			{ matchText: 'cb carrefour', targetCategory: 'Courses', enabled: true, isRegex: false }
		]);
		expect(await suggestionsOf(s)).toEqual([]);
	});

	// A double tap, or a stale page: the second post finds no suggestion, so no second rule.
	it('refuses a text that is no longer suggested, and creates nothing', async () => {
		const s = await seed();
		await habit(s);
		await post(s, 'acceptSuggestion', 'cb carrefour');
		const again = await post(s, 'acceptSuggestion', 'cb carrefour');
		expect(again.status).toBe(409);
		expect(await prisma.categoryRule.count({ where: { userId: s.userId } })).toBe(1);
	});

	// The posted text selects, never shapes: a near text, a wider one, is not a suggestion.
	it('refuses a posted text that is not exactly one of the suggestions', async () => {
		const s = await seed();
		await habit(s);
		for (const text of ['carrefour', 'cb carrefour ', 'CB CARREFOUR', ''])
			expect((await post(s, 'acceptSuggestion', text)).status).toBe(409);
		expect(await prisma.categoryRule.count({ where: { userId: s.userId } })).toBe(0);
	});

	it('hides a dismissed suggestion and stores only its text', async () => {
		const s = await seed();
		await habit(s);
		const dismissed = await post(s, 'dismissSuggestion', 'cb carrefour');
		expect(dismissed.status).toBeUndefined();
		expect(await suggestionsOf(s)).toEqual([]);
		expect(
			await prisma.dismissedRuleSuggestion.findMany({
				where: { userId: s.userId },
				select: { matchText: true }
			})
		).toEqual([{ matchText: 'cb carrefour' }]);
		expect(await prisma.categoryRule.count({ where: { userId: s.userId } })).toBe(0);
	});

	// The posted text only SELECTS among the poster's own suggestions: another member's habit is
	// never one of them, so the post writes nothing anywhere.
	it("treats another member's text as not suggested, for both actions", async () => {
		const owner = await seed();
		const intruder = await seed();
		const open = await habit(owner);
		await row(intruder, 'CB CARREFOUR 07/03');
		expect((await post(intruder, 'acceptSuggestion', 'cb carrefour')).status).toBe(409);
		expect((await post(intruder, 'dismissSuggestion', 'cb carrefour')).status).toBe(409);
		expect(
			await prisma.categoryRule.count({
				where: { userId: { in: [owner.userId, intruder.userId] } }
			})
		).toBe(0);
		expect(
			await prisma.dismissedRuleSuggestion.count({
				where: { userId: { in: [owner.userId, intruder.userId] } }
			})
		).toBe(0);
		expect((await pinOf(open[0])).manualCategory).toBeNull();
		expect(await suggestionsOf(owner)).toHaveLength(1);
	});

	// The count is what the new rule wins: a row an existing rule files is that rule's.
	it('does not count an open row an existing live rule already files', async () => {
		const s = await seed();
		await habit(s);
		const cinema = await row(s, 'CB CARREFOUR CINEMA 08/03');
		await prisma.categoryRule.create({
			data: { userId: s.userId, name: 'Cinema', matchText: 'cinema', targetCategory: 'Loisirs' }
		});
		expect((await suggestionsOf(s))[0].count).toBe(2);
		const accepted = await post(s, 'acceptSuggestion', 'cb carrefour');
		expect(accepted.appliedCount).toBe(2);
		expect((await pinOf(cinema)).manualCategory).toBeNull();
	});

	// Contradiction pass F1: a pin from before #1013 reads as unknown, yet still files the text.
	it('suggests nothing when an older pin of unknown author files the text elsewhere', async () => {
		const s = await seed();
		await habit(s);
		const old = await row(s, 'CB CARREFOUR 01/01', undefined, 1);
		await prisma.transaction.update({
			where: { id: old },
			data: { ...manualCategoryUpdate('Loisirs', 'member'), manualCategorySource: null }
		});
		expect(await suggestionsOf(s)).toEqual([]);
	});

	// Contradiction pass a2: a live rule's condition leaves a row open, and the count follows it.
	it('counts a row an existing rule skips for its account condition', async () => {
		const s = await seed();
		await habit(s);
		const other = await prisma.account.create({
			data: {
				userId: s.userId,
				name: 'Livret',
				nameKey: computeNameKey('Livret'),
				source: 'csv',
				currency: 'EUR',
				exponent: 2
			},
			select: { id: true }
		});
		await prisma.categoryRule.create({
			data: {
				userId: s.userId,
				name: 'Elsewhere',
				matchText: 'carrefour',
				targetCategory: 'Loisirs',
				accountId: other.id
			}
		});
		expect((await suggestionsOf(s))[0].count).toBe(2);
		expect((await post(s, 'acceptSuggestion', 'cb carrefour')).appliedCount).toBe(2);
	});

	// Review: the box shows three, the accept looks at them all, so a reordering never refuses a tap.
	it('accepts a suggestion ranked past the three the box shows', async () => {
		const s = await seed();
		for (const name of ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot']) {
			await row(s, `${name} shop`, 'Courses', 10);
			await row(s, `${name} shop`, 'Courses', 11);
			for (let i = 0; i < (name === 'alpha' ? 1 : 3); i += 1)
				await row(s, `${name} shop`, undefined, 1);
		}
		expect((await suggestionsOf(s)).map((x) => x.matchText)).not.toContain('alpha shop');
		expect((await post(s, 'acceptSuggestion', 'alpha shop')).appliedCount).toBe(1);
	});

	// A split row is out of every rule's reach; a disabled rule files nothing yet holds its text.
	it('counts neither a split row nor a disabled rule, whose text stays held', async () => {
		const s = await seed();
		await habit(s);
		const split = await row(s, 'CB CARREFOUR 04/03', undefined, 4);
		await prisma.transactionSplit.create({
			data: {
				transactionId: split,
				categoryId: s.uncategorizedId,
				amountCents: BigInt(-1234),
				position: 0
			}
		});
		expect((await suggestionsOf(s))[0].count).toBe(2);
		await prisma.categoryRule.create({
			data: {
				userId: s.userId,
				name: 'Off',
				matchText: 'cb carrefour',
				targetCategory: 'Loisirs',
				enabled: false
			}
		});
		expect(await suggestionsOf(s)).toEqual([]);
	});

	it('suggests nothing towards a deleted category', async () => {
		const s = await seed();
		await habit(s);
		await prisma.category.deleteMany({
			where: { userId: s.userId, nameKey: computeNameKey('Courses') }
		});
		expect(await suggestionsOf(s)).toEqual([]);
	});

	it("deletes a member's dismissals with the account", async () => {
		const s = await seed();
		await habit(s);
		await post(s, 'dismissSuggestion', 'cb carrefour');
		await prisma.transaction.deleteMany({ where: { userId: s.userId } });
		await prisma.user.delete({ where: { id: s.userId } });
		expect(await prisma.dismissedRuleSuggestion.count({ where: { userId: s.userId } })).toBe(0);
	});
});
