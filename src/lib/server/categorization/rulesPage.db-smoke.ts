import { beforeAll, describe, expect, it } from 'vitest';
import { parseTableSort } from '$lib/domain/tableSort';
import { RULE_SORT } from '$lib/domain/ruleSort';
import { toCategoryNameKeys } from '$lib/server/categories/references';
import { prisma } from '$lib/server/db';
import { rulesPage } from './rulesPage';

/** The rules on a real engine (#1879): what is listed, found and in which order. */
let userId = '';
const live = toCategoryNameKeys([{ name: 'Food' }, { name: 'Épargne' }]);
const ask = async (sort = '', changes: Partial<Parameters<typeof rulesPage>[1]> = {}) => {
	const { rows, paging } = await rulesPage(
		userId,
		{
			search: '',
			page: null,
			perPage: 25,
			sort: parseTableSort(sort, RULE_SORT),
			defaults: false,
			...changes
		},
		live
	);
	return { names: rows.map(({ name }) => name), total: paging.total };
};

beforeAll(async () => {
	const member = async (name: string) =>
		(
			await prisma.user.create({
				data: { email: `rules-${name}-${Date.now()}@example.test`, passwordHash: 'x', role: 'USER' }
			})
		).id;
	userId = await member('a');
	const other = await member('b');
	const rule = (n: number, name: string, targetCategory: string, more: object = {}) => ({
		userId,
		name,
		matchText: `text-${n}`,
		targetCategory,
		createdAt: new Date(Date.UTC(2026, 0, n)),
		...more
	});
	await prisma.categoryRule.createMany({
		data: [
			rule(1, 'shop 10', 'Food'),
			rule(2, 'Shop 9', 'Épargne'),
			rule(3, 'Élan', 'Gone'),
			rule(4, 'apple', 'Food', { enabled: false }),
			rule(5, 'Netflix', 'Food', { defaultRuleKey: 'netflix' }),
			rule(6, 'Theirs', 'Food', { userId: other })
		]
	});
});

describe('the rules a page at a time (#1879)', () => {
	it('lists the member’s own, newest first, and the predefined ones when asked', async () => {
		expect(await ask()).toEqual({ names: ['apple', 'Élan', 'Shop 9', 'shop 10'], total: 4 });
		expect((await ask('', { defaults: true })).names[0]).toBe('Netflix');
	});

	it('reaches a folded predefined rule by a search', async () => {
		expect((await ask('', { search: 'netfl' })).names).toEqual(['Netflix']);
	});

	it('finds by name, text and category, whatever the accents and capitals', async () => {
		expect((await ask('', { search: 'elan' })).names).toEqual(['Élan']);
		expect((await ask('', { search: 'text-2' })).names).toEqual(['Shop 9']);
		expect((await ask('', { search: 'epargne' })).names).toEqual(['Shop 9']);
	});

	it('sorts names as a person does, both ways', async () => {
		const names = ['apple', 'Élan', 'Shop 9', 'shop 10'];
		expect((await ask('name:asc')).names).toEqual(names);
		expect((await ask('name:desc')).names).toEqual([...names].reverse());
	});

	it('sorts by category, the equal ones newest first', async () => {
		expect((await ask('category:asc')).names).toEqual(['Shop 9', 'apple', 'shop 10', 'Élan']);
	});

	it('puts those that run first, then the paused, then the ones off', async () => {
		expect((await ask('status:asc')).names).toEqual(['Shop 9', 'shop 10', 'Élan', 'apple']);
	});

	it('turns the page of a sorted list', async () => {
		expect(await ask('name:asc', { perPage: 3, page: '2' })).toEqual({
			names: ['shop 10'],
			total: 4
		});
	});
});
