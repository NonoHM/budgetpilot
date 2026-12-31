import { env } from '$env/dynamic/private';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { MAX_SELECTED } from '$lib/domain/transactionSelection';
import { deleteCategoryWithin, renameCategoryWithin } from '$lib/server/categories/service';
import { prisma } from '$lib/server/db';
import * as authz from '$lib/server/logging/authz';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { manualCategoryUpdate } from './manualCategory';
import { resolveTransactionScope } from './scope';
import { fileSelected, listSelectable, undoFiling } from './selection';

/** Filing the ticked rows in one category and undoing it (#1879), on a real engine. */
if (!process.env.DATABASE_URL || /(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('Set DATABASE_URL to a throwaway database: this suite writes to it.');
}
env.RATE_LIMIT_HASH_SECRET = 'a9'.repeat(32);

const users: string[] = [];
afterAll(async () => {
	// Transactions first: a split part's category has no cascade.
	await prisma.transaction.deleteMany({ where: { userId: { in: users } } });
	await prisma.user.deleteMany({ where: { id: { in: users } } });
});

async function member() {
	const { id: userId } = await prisma.user.create({
		data: { email: `select-${crypto.randomUUID()}@budgetpilot.invalid`, passwordHash: 'none' },
		select: { id: true }
	});
	users.push(userId);
	const { id: accountId } = await prisma.account.create({
		data: { ...DEFAULT_DENOMINATION, userId, name: 'Main' },
		select: { id: true }
	});
	const categories: Record<string, string> = {};
	for (const name of ['Food', 'Leisure', 'Home'])
		categories[name] = (
			await prisma.category.create({
				data: { userId, name, nameKey: computeNameKey(name) },
				select: { id: true }
			})
		).id;
	const row = async (over: Record<string, unknown> = {}) =>
		(
			await prisma.transaction.create({
				data: {
					...DEFAULT_DENOMINATION,
					userId,
					accountId,
					categoryId: categories.Food,
					date: new Date('2026-03-01T00:00:00.000Z'),
					label: 'row',
					amountCents: -100,
					type: 'expense',
					source: 'manual',
					...over
				},
				select: { id: true }
			})
		).id;
	const split = async () => {
		const id = await row();
		await prisma.transactionSplit.createMany({
			data: [categories.Food, categories.Home].map((categoryId, position) => ({
				transactionId: id,
				categoryId,
				amountCents: -50,
				position
			}))
		});
		return id;
	};
	const pin = (id: string) =>
		prisma.transaction.findUniqueOrThrow({
			where: { id },
			select: {
				manualCategory: true,
				manualCategoryKey: true,
				manualCategorySource: true,
				manualCategorySourceKey: true,
				natureManual: true
			}
		});
	return { userId, categories, row, split, pin };
}

let me: Awaited<ReturnType<typeof member>>;
const refused = vi.spyOn(authz, 'logReferenceRefused').mockImplementation(() => {});
beforeEach(async () => {
	me = await member();
	refused.mockClear();
});

describe('fileSelected and undoFiling', () => {
	it('files every row, then gives each its own former category and author back', async () => {
		const ids = [
			await me.row(),
			await me.row(manualCategoryUpdate('Home', 'rule')),
			await me.row(manualCategoryUpdate('Home', 'acceptedSuggestion')),
			await me.row({ ...manualCategoryUpdate('Food', 'member'), natureManual: 'investment' })
		];
		const before = await Promise.all(ids.map(me.pin));

		const result = (await fileSelected(me.userId, ids, me.categories.Leisure))!;
		expect(result).toMatchObject({
			category: 'Leisure',
			filed: 4,
			already: 0,
			split: 0,
			missed: 0
		});
		for (const id of ids)
			expect(await me.pin(id)).toMatchObject(manualCategoryUpdate('Leisure', 'member'));
		expect((await me.pin(ids[3])).natureManual).toBe('investment');

		expect(await undoFiling(me.userId, result.undo)).toEqual({ undone: 4, kept: 0 });
		expect(await Promise.all(ids.map(me.pin))).toEqual(before);
		// Pressed twice.
		expect(await undoFiling(me.userId, result.undo)).toEqual({ undone: 0, kept: 4 });
		expect(refused).not.toHaveBeenCalled();
	});

	it('leaves a split row, and one the member had put there, and counts them', async () => {
		const split = await me.split();
		const there = await me.row(manualCategoryUpdate('leisure', 'member'));
		const before = [await me.pin(split), await me.pin(there)];
		const result = (await fileSelected(
			me.userId,
			[split, there, await me.row()],
			me.categories.Leisure
		))!;
		expect(result).toMatchObject({ filed: 1, already: 1, split: 1, missed: 0 });
		expect([await me.pin(split), await me.pin(there)]).toEqual(before);
	});

	it('makes the member the author where a rule or the file had put the row there', async () => {
		const ids = [
			await me.row({ categoryId: me.categories.Leisure }),
			await me.row(manualCategoryUpdate('Leisure', 'rule'))
		];
		const before = await Promise.all(ids.map(me.pin));
		const { filed, undo } = (await fileSelected(me.userId, ids, me.categories.Leisure))!;
		expect(filed).toBe(2);
		for (const id of ids) expect((await me.pin(id)).manualCategorySource).toBe('member');
		await undoFiling(me.userId, undo);
		expect(await Promise.all(ids.map(me.pin))).toEqual(before);
	});

	it('sent twice, writes nothing the second time', async () => {
		const ids = [await me.row(), await me.row()];
		await fileSelected(me.userId, ids, me.categories.Home);
		expect(await fileSelected(me.userId, ids, me.categories.Home)).toMatchObject({
			filed: 0,
			already: 2,
			undo: { rows: [] }
		});
	});

	it("never files another member's row, nor in their category, nor undoes theirs", async () => {
		const other = await member();
		const theirs = await other.row();
		const mine = await me.row();
		expect(await fileSelected(me.userId, [mine], other.categories.Leisure)).toBeNull();
		expect(refused).toHaveBeenLastCalledWith(me.userId, 'category');
		expect((await me.pin(mine)).manualCategory).toBeNull();

		const result = await fileSelected(me.userId, [mine, theirs], me.categories.Leisure);
		expect(result).toMatchObject({ filed: 1, missed: 1 });
		expect(refused).toHaveBeenLastCalledWith(me.userId, 'transaction');
		expect((await me.pin(theirs)).manualCategory).toBeNull();

		// Both members have a « Leisure »: only the owner's id tells the rows apart.
		await fileSelected(other.userId, [theirs], other.categories.Leisure);
		refused.mockClear();
		expect(
			await undoFiling(me.userId, {
				to: me.categories.Leisure,
				rows: [{ id: theirs, from: null, by: null }]
			})
		).toEqual({ undone: 0, kept: 1 });
		expect((await me.pin(theirs)).manualCategory).toBe('Leisure');
		expect(refused).toHaveBeenCalledWith(me.userId, 'transaction');
	});

	it('keeps on undo what was chosen or split since', async () => {
		const [chosen, split, left, ruled, unsigned] = [
			await me.row(),
			await me.row(),
			await me.row(),
			await me.row(),
			await me.row()
		];
		const { undo } = (await fileSelected(
			me.userId,
			[chosen, split, left, ruled, unsigned],
			me.categories.Leisure
		))!;
		await prisma.transaction.update({
			where: { id: chosen },
			data: manualCategoryUpdate('Home', 'member')
		});
		await prisma.transaction.update({
			where: { id: ruled },
			data: manualCategoryUpdate('Leisure', 'rule')
		});
		// An older version writes the category and leaves its author as it was.
		await prisma.transaction.update({
			where: { id: unsigned },
			data: { manualCategory: 'Home', manualCategoryKey: computeNameKey('Home') }
		});
		await prisma.transactionSplit.create({
			data: {
				transactionId: split,
				categoryId: me.categories.Home,
				amountCents: -100,
				position: 0
			}
		});
		expect(await undoFiling(me.userId, undo)).toEqual({ undone: 1, kept: 4 });
		expect((await me.pin(chosen)).manualCategory).toBe('Home');
		expect((await me.pin(unsigned)).manualCategory).toBe('Home');
		expect((await me.pin(split)).manualCategory).toBe('Leisure');
		expect((await me.pin(ruled)).manualCategorySource).toBe('rule');
		expect((await me.pin(left)).manualCategory).toBeNull();
	});

	it('follows both categories when they are renamed before the undo', async () => {
		const id = await me.row(manualCategoryUpdate('Home', 'rule'));
		const { undo } = (await fileSelected(me.userId, [id], me.categories.Leisure))!;
		await prisma.$transaction(async (tx) => {
			await renameCategoryWithin(tx, me.userId, me.categories.Leisure, 'Outings');
			await renameCategoryWithin(tx, me.userId, me.categories.Home, 'House');
		});
		expect(await undoFiling(me.userId, undo)).toEqual({ undone: 1, kept: 0 });
		expect(await me.pin(id)).toMatchObject(manualCategoryUpdate('House', 'rule'));
	});

	it('leaves a row whose former category was deleted before the undo', async () => {
		const id = await me.row(manualCategoryUpdate('Home', 'member'));
		const { undo } = (await fileSelected(me.userId, [id], me.categories.Leisure))!;
		await prisma.$transaction((tx) =>
			deleteCategoryWithin(tx, me.userId, me.categories.Home, me.categories.Food)
		);
		expect(await undoFiling(me.userId, undo)).toEqual({ undone: 0, kept: 1 });
		expect((await me.pin(id)).manualCategory).toBe('Leisure');
	});

	it('offers no undo for a former pin that names no category', async () => {
		const id = await me.row(manualCategoryUpdate('Gone long ago', 'member'));
		expect(await fileSelected(me.userId, [id], me.categories.Home)).toMatchObject({
			filed: 1,
			undo: { rows: [] }
		});
	});
});

describe('listSelectable', () => {
	const selectable = async (query: string) => {
		const scope = await resolveTransactionScope(me.userId, new URL(`https://app.test/?${query}`));
		if (scope.kind === 'invalid') throw new Error('invalid');
		return listSelectable(scope);
	};

	it('gives every row of the filter and the amount its line shows', async () => {
		const other = await member();
		await other.row();
		// An import stores an expense without its sign.
		const imported = await me.row({ label: 'Shop', amountCents: 300, source: 'csv' });
		const split = await me.split();
		const income = await me.row({ amountCents: 900, type: 'income' });
		const amounts = async (query: string) =>
			Object.fromEntries((await selectable(query))!.map((row) => [row.id, row.amountCents]));

		expect(await amounts('')).toEqual({ [imported]: -300, [split]: -100, [income]: 900 });
		expect(await amounts('q=shop')).toEqual({ [imported]: -300 });
		expect(await amounts('category=Home')).toEqual({ [split]: -50 });
	});

	it('refuses past the limit, with and without a search', async () => {
		const one = {
			...DEFAULT_DENOMINATION,
			userId: me.userId,
			accountId: (await prisma.account.findFirstOrThrow({ where: { userId: me.userId } })).id,
			categoryId: me.categories.Food,
			date: new Date('2026-03-01T00:00:00.000Z'),
			label: 'row',
			amountCents: -100,
			type: 'expense' as const,
			source: 'manual'
		};
		await prisma.transaction.createMany({ data: Array(MAX_SELECTED).fill(one) });
		expect(await selectable('')).toHaveLength(MAX_SELECTED);
		await me.row();
		expect(await selectable('')).toBeNull();
		expect(await selectable('q=row')).toBeNull();
	});
});
