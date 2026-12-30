import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { shiftMonth } from '$lib/domain/budget';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { prisma } from '$lib/server/db';
import type { Prisma } from '$lib/server/database/types';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { getCurrentMonth } from '$lib/server/budget/dashboard';
import { saveBudget } from '$lib/server/budget/dashboard';
import { applyBudgetProposals, readBudgetProposals } from '$lib/server/budget/prefill';
import { deleteCategoryWithin, renameCategoryWithin } from '$lib/server/categories/service';
import { env } from '$env/dynamic/private';
import * as m from '$lib/paraglide/messages';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';

// The save writes data events whose user pseudonym is keyed by this secret, and db-smoke's `$env`
// is an empty stub, so the secret is a fixture of the file.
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
 * #1522 end to end, against stored rows: what « Fill from history » proposes and what its save
 * writes. Each figure separates one break, named beside it.
 */

const month = getCurrentMonth();
const token = crypto.randomUUID().slice(0, 8);
const GROCERIES = `Groceries ${token}`;
const STREAMING = `Streaming ${token}`;
const ABROAD = `Abroad ${token}`;
const HOUSEHOLD = `Household ${token}`;
const SAVINGS = `Savings ${token}`;

let userId: string;

async function seedMember(scale = 1) {
	const user = await prisma.user.create({
		data: {
			email: `prefill-${crypto.randomUUID()}@budgetpilot.invalid`,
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
	const categories = new Map<string, string>();
	for (const name of [GROCERIES, STREAMING, ABROAD, HOUSEHOLD, SAVINGS]) {
		const category = await prisma.category.create({
			data: { userId: user.id, name, nameKey: computeNameKey(name) },
			select: { id: true }
		});
		categories.set(name, category.id);
	}
	const spend = (name: string, monthIso: string, day: number, cents: number, label: string) =>
		prisma.transaction.create({
			data: {
				...DEFAULT_DENOMINATION,
				userId: user.id,
				accountId: account.id,
				categoryId: categories.get(name)!,
				date: new Date(`${monthIso}-${String(day).padStart(2, '0')}T00:00:00.000Z`),
				label,
				amountCents: -cents * scale,
				type: 'expense',
				source: 'manual'
			}
		});
	// Groceries in each of the last six full months: 60 a month, plus 1 000 in the CURRENT month,
	// which a proposal reading the current month would average in.
	for (let delta = -6; delta <= -1; delta++)
		await spend(GROCERIES, shiftMonth(month, delta), 10, 6_000, `Market ${delta}`);
	await spend(GROCERIES, month, 1, 100_000, 'Market now');
	// A subscription started three months ago, on the 28th so the last one is never stale: 6
	// months average it to 7.50, its recurring amount is 15.
	for (let delta = -3; delta <= -1; delta++)
		await spend(STREAMING, shiftMonth(month, delta), 28, 1_500, 'STREAMFLIX');
	await spend(ABROAD, shiftMonth(month, -1), 12, 9_000, 'Hotel');
	// A monthly 100 filed under Household and split 30 Household / 70 Groceries. Its stream belongs
	// to Household; budgeting the stream's whole 100 there would count 70 of it twice.
	for (let delta = -3; delta <= -1; delta++) {
		const parent = await spend(HOUSEHOLD, shiftMonth(month, delta), 20, 10_000, 'HOMESTORE');
		await prisma.transactionSplit.createMany({
			data: [
				{
					transactionId: parent.id,
					categoryId: categories.get(HOUSEHOLD)!,
					amountCents: -3_000 * scale,
					position: 0
				},
				{
					transactionId: parent.id,
					categoryId: categories.get(GROCERIES)!,
					amountCents: -7_000 * scale,
					position: 1
				}
			]
		});
	}
	// Savings is a transfer nature: once budgeted, the dashboard would start counting it.
	await spend(SAVINGS, shiftMonth(month, -1), 3, 20_000, 'To savings');
	await prisma.categoryNatureMapping.create({
		data: {
			userId: user.id,
			categoryName: SAVINGS,
			categoryNameKey: computeNameKey(SAVINGS),
			nature: 'transfer'
		}
	});
	return user.id;
}

beforeEach(async () => {
	userId = await seedMember();
	// Another member, same names, ten times the amounts: never reaches this one's proposal.
	await seedMember(10);
	// A budget kept in another currency for ABROAD: base currency only, so it is not proposed.
	await prisma.monthlyBudget.create({
		data: {
			currency: 'GBP',
			exponent: 2,
			userId,
			categoryName: ABROAD,
			categoryNameKey: computeNameKey(ABROAD),
			amountCents: 5_000
		}
	});
});

const mine = (rows: { categoryName: string }[]) =>
	rows.filter((row) => row.categoryName.endsWith(token));

describe('readBudgetProposals (#1522)', () => {
	it('averages the last full months, not the current one, and only this member', async () => {
		// 60 + the 70 split part per month: the current month's 1 000 or the other member's rows
		// would move it.
		const proposals = mine((await readBudgetProposals(userId, 3)).proposals);
		expect(proposals.find((row) => row.categoryName === GROCERIES)).toEqual({
			categoryName: GROCERIES,
			currentCents: null,
			carries: false,
			proposedCents: 13_000,
			source: 'average'
		});
	});

	it('takes the recurring amount where the average under-weights a new subscription', async () => {
		// History starts on the 10th six months back, so five months are covered: 3 x 15 over 5 is
		// 9, the stream says 15. Counting the partial month would not change the winner, the
		// domain spec separates that.
		const proposals = mine((await readBudgetProposals(userId, 6)).proposals);
		expect(proposals.find((row) => row.categoryName === STREAMING)).toEqual({
			categoryName: STREAMING,
			currentCents: null,
			carries: false,
			proposedCents: 1_500,
			source: 'recurring'
		});
	});

	it('budgets a split stream at its parts, not at the whole payment', async () => {
		const proposals = mine((await readBudgetProposals(userId, 3)).proposals);
		expect(proposals.find((row) => row.categoryName === HOUSEHOLD)).toMatchObject({
			proposedCents: 3_000,
			source: 'average'
		});
	});

	it('leaves out a transfer category and one budgeted in another currency', async () => {
		const proposals = mine((await readBudgetProposals(userId, 3)).proposals);
		expect(proposals.map((row) => row.categoryName).sort()).toEqual([
			GROCERIES,
			HOUSEHOLD,
			STREAMING
		]);
	});

	it('shows the current limit, and leaves out a category already at its proposal', async () => {
		await prisma.monthlyBudget.create({
			data: {
				...DEFAULT_DENOMINATION,
				userId,
				categoryName: GROCERIES,
				categoryNameKey: computeNameKey(GROCERIES),
				amountCents: 4_000,
				carryFromMonth: month
			}
		});
		const before = mine((await readBudgetProposals(userId, 3)).proposals);
		// `carries`: a new limit restarts the carry, so the page leaves such a row unticked.
		expect(before.find((row) => row.categoryName === GROCERIES)).toMatchObject({
			currentCents: 4_000,
			carries: true
		});
		await prisma.monthlyBudget.updateMany({
			where: { userId, categoryName: GROCERIES },
			data: { amountCents: 13_000 }
		});
		const after = mine((await readBudgetProposals(userId, 3)).proposals);
		expect(after.map((row) => row.categoryName).sort()).toEqual([HOUSEHOLD, STREAMING]);
	});
});

describe('readBudgetProposals says why it is empty (#1522)', () => {
	it('counts the full months it read: none for a member with no history', async () => {
		const fresh = await prisma.user.create({
			data: {
				email: `prefill-${crypto.randomUUID()}@budgetpilot.invalid`,
				passwordHash: 'db-smoke-not-a-real-hash'
			},
			select: { id: true }
		});
		expect(await readBudgetProposals(fresh.id, 6)).toEqual({
			months: [],
			choices: [{ window: 3, months: 0 }],
			uncategorizedCount: 0,
			proposals: []
		});
		// The seeded member's history starts on the 10th six months back: five full months.
		const read = await readBudgetProposals(userId, 6);
		expect(read.months).toEqual([-1, -2, -3, -4, -5].map((delta) => shiftMonth(month, delta)));
		expect(read.choices).toEqual([
			{ window: 3, months: 3 },
			{ window: 6, months: 5 }
		]);
	});
});

describe('readBudgetProposals counts the spending it leaves out (#1787)', () => {
	it('counts uncategorized expenses of the months read, and nothing else', async () => {
		const account = await prisma.account.findFirstOrThrow({ where: { userId } });
		const bucket = await prisma.category.create({
			data: {
				userId,
				name: UNCLASSIFIED_CATEGORY,
				nameKey: computeNameKey(UNCLASSIFIED_CATEGORY)
			},
			select: { id: true }
		});
		const groceries = await prisma.category.findFirstOrThrow({
			where: { userId, name: GROCERIES }
		});
		const add = (delta: number, over: Partial<Prisma.TransactionUncheckedCreateInput> = {}) =>
			prisma.transaction.create({
				data: {
					...DEFAULT_DENOMINATION,
					userId,
					accountId: account.id,
					categoryId: bucket.id,
					date: new Date(`${shiftMonth(month, delta)}-05T00:00:00.000Z`),
					label: 'KINO NOVA',
					amountCents: -1_500,
					type: 'expense',
					source: 'manual',
					...over
				},
				select: { id: true }
			});
		const counted = async (window: 3 | 6 = 3) =>
			(await readBudgetProposals(userId, window)).uncategorizedCount;
		expect(await counted()).toBe(0);

		await add(-1);
		await add(-3);
		expect(await counted()).toBe(2);
		// The pile as an imported category column spells it: left out, so never proposed as well.
		await prisma.category.update({ where: { id: bucket.id }, data: { name: 'Uncategorized' } });
		expect(
			(await readBudgetProposals(userId, 3)).proposals.map((row) => row.categoryName)
		).not.toContain('Uncategorized');

		// Each of these would move the count if its own clause were missing.
		await add(0); // the current month is not averaged
		await add(-4); // outside three months, inside six
		await add(-1, { amountCents: 5_000, type: 'income' });
		await add(-1, { natureManual: 'transfer' }); // the member said it is not spending
		await add(-1, { manualCategory: GROCERIES, manualCategoryKey: computeNameKey(GROCERIES) });
		const split = await add(-1);
		await prisma.transactionSplit.create({
			data: {
				transactionId: split.id,
				categoryId: groceries.id,
				amountCents: -1_500,
				position: 0
			}
		});
		// Another member's pile.
		await prisma.transaction.updateMany({
			where: { userId: await seedMember(10) },
			data: {
				manualCategory: UNCLASSIFIED_CATEGORY,
				manualCategoryKey: computeNameKey(UNCLASSIFIED_CATEGORY)
			}
		});
		const out = await add(-1);
		const back = await add(-1, { amountCents: 1_500, type: 'income' });
		// A linked transfer is stored on both legs.
		await prisma.transaction.update({ where: { id: out.id }, data: { transferPairId: back.id } });
		await prisma.transaction.update({ where: { id: back.id }, data: { transferPairId: out.id } });
		expect(await counted()).toBe(2);
		expect(await counted(6)).toBe(3);

		// A fee the member marked by hand is spending all the same.
		await add(-2, { natureManual: 'fee' });
		expect(await counted()).toBe(3);
	});
});

describe('readBudgetProposals over free-text names (#1522)', () => {
	it('skips a typed category that only reads as the reserved bucket, rather than failing the page', async () => {
		// A manual category typed with a trailing space: the manual form would refuse it as the
		// reserved name, and a proposal that asked the same question by throwing took /budgets down.
		const account = await prisma.account.findFirstOrThrow({ where: { userId } });
		const category = await prisma.category.findFirstOrThrow({ where: { userId, name: GROCERIES } });
		await prisma.transaction.create({
			data: {
				...DEFAULT_DENOMINATION,
				userId,
				accountId: account.id,
				categoryId: category.id,
				manualCategory: `${UNCLASSIFIED_CATEGORY} `,
				manualCategoryKey: computeNameKey(`${UNCLASSIFIED_CATEGORY} `),
				date: new Date(`${shiftMonth(month, -1)}-05T00:00:00.000Z`),
				label: 'Typed',
				amountCents: -1_000,
				type: 'expense',
				source: 'manual'
			}
		});
		const { proposals } = await readBudgetProposals(userId, 3);
		expect(proposals.map((row) => row.categoryName)).not.toContain(`${UNCLASSIFIED_CATEGORY} `);
		expect(mine(proposals).length).toBe(3);
	});
});

describe('applyBudgetProposals (#1522)', () => {
	it('saves only the ticked categories, at the amount the server recomputes', async () => {
		const saved = await applyBudgetProposals(userId, 3, [
			{ categoryName: GROCERIES.toUpperCase(), proposedCents: 13_000, currentCents: null }
		]);
		expect(saved).toBe(1);
		const rows = await prisma.monthlyBudget.findMany({
			where: { userId, currency: DEFAULT_DENOMINATION.currency },
			select: { categoryName: true, amountCents: true }
		});
		expect(rows.map((row) => [row.categoryName, Number(row.amountCents)])).toEqual([
			[GROCERIES, 13_000]
		]);
	});

	it('refuses the whole post when one category is not in the proposal, and writes nothing', async () => {
		// ABROAD is held in GBP: saving it would silently rewrite that budget into the base.
		await expect(
			applyBudgetProposals(userId, 3, [
				{ categoryName: GROCERIES, proposedCents: 13_000, currentCents: null },
				{ categoryName: ABROAD, proposedCents: 9_000, currentCents: null }
			])
		).rejects.toMatchObject({ status: 400, body: { message: m.budgets_prefill_error_changed() } });
		const rows = await prisma.monthlyBudget.findMany({ where: { userId } });
		expect(rows.map((row) => [row.categoryName, row.currency])).toEqual([[ABROAD, 'GBP']]);
	});

	it('refuses an amount other than the one it recomputes, and writes nothing', async () => {
		// The screen showed 120: spend moved since. Saving 130 silently would write a figure the
		// member never saw.
		await expect(
			applyBudgetProposals(userId, 3, [
				{ categoryName: GROCERIES, proposedCents: 12_000, currentCents: null }
			])
		).rejects.toMatchObject({ status: 400, body: { message: m.budgets_prefill_error_changed() } });
		expect(await prisma.monthlyBudget.count({ where: { userId } })).toBe(1);
	});

	it('refuses a budget set since the proposal was shown, and leaves its limit and carry alone', async () => {
		// #1561: shown as a new budget, then created from another tab. The proposed amount has not
		// moved, so only the current limit tells the two states apart.
		const { proposals } = await readBudgetProposals(userId, 3);
		const shown = proposals.find((row) => row.categoryName === GROCERIES)!;
		await saveBudget(userId, { category: GROCERIES, limit: '500', carry: 'true' });

		await expect(applyBudgetProposals(userId, 3, [shown])).rejects.toMatchObject({
			status: 400,
			body: { message: m.budgets_prefill_error_changed() }
		});
		const kept = await prisma.monthlyBudget.findFirstOrThrow({
			where: { userId, categoryNameKey: computeNameKey(GROCERIES) }
		});
		expect(Number(kept.amountCents)).toBe(50_000);
	});

	it.each(['renamed', 'deleted'])(
		'refuses the whole post when a category is %s once the proposals are read (#1837)',
		async (change) => {
			const picks = (await readBudgetProposals(userId, 3)).proposals.filter(({ categoryName }) =>
				[GROCERIES, STREAMING].includes(categoryName)
			);
			expect(picks).toHaveLength(2);
			const before = await prisma.monthlyBudget.count({ where: { userId } });
			const { id } = await prisma.category.findFirstOrThrow({
				where: { userId, nameKey: computeNameKey(picks[1].categoryName) }
			});
			const { id: other } = await prisma.category.findFirstOrThrow({
				where: { userId, nameKey: computeNameKey(SAVINGS) }
			});
			// The natures are among the last rows the proposals read.
			const read = prisma.categoryNatureMapping.findMany.bind(prisma.categoryNatureMapping);
			vi.spyOn(prisma.categoryNatureMapping, 'findMany').mockImplementationOnce((async (
				query: never
			) => {
				const rows = await read(query);
				await new Promise((resolve) => setTimeout(resolve, 200));
				await prisma.$transaction(async (tx) => {
					if (change === 'renamed') await renameCategoryWithin(tx, userId, id, `Moved ${token}`);
					else await deleteCategoryWithin(tx, userId, id, other);
				});
				return rows;
			}) as never);
			await expect(applyBudgetProposals(userId, 3, picks)).rejects.toMatchObject({
				status: 400,
				body: { message: m.budgets_prefill_error_changed() }
			});
			vi.restoreAllMocks();
			expect(await prisma.monthlyBudget.count({ where: { userId } })).toBe(before);
			expect(
				await prisma.category.count({
					where: { userId, nameKey: computeNameKey(picks[1].categoryName) }
				})
			).toBe(0);
		}
	);

	it('refuses the whole post when a limit is saved in another tab once the proposals are read', async () => {
		const picks = (await readBudgetProposals(userId, 3)).proposals.filter(
			({ categoryName, currentCents }) =>
				[GROCERIES, STREAMING].includes(categoryName) || currentCents === null
		);
		const { categoryName } = picks.find(({ currentCents }) => currentCents === null)!;
		const read = prisma.categoryNatureMapping.findMany.bind(prisma.categoryNatureMapping);
		vi.spyOn(prisma.categoryNatureMapping, 'findMany').mockImplementationOnce((async (
			query: never
		) => {
			const rows = await read(query);
			await new Promise((resolve) => setTimeout(resolve, 200));
			await saveBudget(userId, { category: categoryName, limit: '77' });
			return rows;
		}) as never);
		await expect(applyBudgetProposals(userId, 3, picks)).rejects.toMatchObject({
			status: 400,
			body: { message: m.budgets_prefill_error_changed() }
		});
		vi.restoreAllMocks();
		const kept = await prisma.monthlyBudget.findFirstOrThrow({
			where: { userId, categoryNameKey: computeNameKey(categoryName) }
		});
		expect(Number(kept.amountCents)).toBe(7_700);
	});

	it('refuses an empty pick', async () => {
		await expect(applyBudgetProposals(userId, 3, [])).rejects.toMatchObject({
			status: 400,
			body: { message: m.budgets_prefill_error_none() }
		});
	});
});
