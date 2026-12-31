import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_SELECTED } from '$lib/domain/transactionSelection';

// What the actions pass on and refuse. The writes themselves: selection.db-smoke.ts, bulk.db-smoke.ts.
const service = vi.hoisted(() => ({
	fileSelected: vi.fn(),
	undoFiling: vi.fn(),
	applyTagToFilteredSet: vi.fn()
}));
vi.mock('$lib/server/db', () => ({ prisma: {} }));
vi.mock('$lib/server/transactions/selection', async (original) => ({
	...(await original<typeof import('$lib/server/transactions/selection')>()),
	fileSelected: service.fileSelected,
	undoFiling: service.undoFiling
}));
vi.mock('$lib/server/tags/bulk', async (original) => ({
	...(await original<typeof import('$lib/server/tags/bulk')>()),
	applyTagToFilteredSet: service.applyTagToFilteredSet
}));

const { actions } = await import('./+page.server');
const user = { id: 'user-a', email: 'a@example.test', role: 'USER' as const };

type Answer = { status?: number; data?: Record<string, unknown> } & Record<string, unknown>;
const run = async (
	name: 'tagSelected' | 'fileSelected' | 'undoFiling',
	fields: Record<string, string>,
	member: typeof user | null = user
) => {
	const body = new FormData();
	for (const [key, value] of Object.entries(fields)) body.set(key, value);
	return (await actions[name]!({
		locals: { user: member },
		url: new URL('http://localhost/transactions?q=shop'),
		request: new Request('http://localhost/transactions', { method: 'POST', body })
	} as never)) as Answer;
};

const TICKED = 'transaction-1,transaction-2';
const UNREADABLE = {
	nothing: '',
	'an empty id': 'transaction-1,',
	'an id that is none': 'transaction-1,../../etc',
	'one more than an action may change': Array.from(
		{ length: MAX_SELECTED + 1 },
		(_, n) => `transaction-${n}`
	).join(',')
};

beforeEach(() => vi.clearAllMocks());

describe('tagSelected', () => {
	it('tags the ticked rows of the signed-in member, whatever the filter of the page', async () => {
		service.applyTagToFilteredSet.mockResolvedValue({
			outcome: 'ok',
			tagId: 'tag-trip',
			tagName: 'Trip',
			linkedTransactionIds: ['transaction-1']
		});
		const answer = await run('tagSelected', { transactionIds: TICKED, tagName: ' Trip ' });
		expect(service.applyTagToFilteredSet).toHaveBeenCalledExactlyOnceWith(
			'user-a',
			{ userId: 'user-a', id: { in: ['transaction-1', 'transaction-2'] } },
			'Trip'
		);
		expect(answer.bulkTagResult).toMatchObject({ tagId: 'tag-trip', appliedCount: 1 });
	});

	it.each(Object.entries(UNREADABLE))('refuses %s whole', async (_, transactionIds) => {
		expect((await run('tagSelected', { transactionIds, tagName: 'Trip' })).status).toBe(400);
		expect(service.applyTagToFilteredSet).not.toHaveBeenCalled();
	});

	it('refuses a tag with no name', async () => {
		expect((await run('tagSelected', { transactionIds: TICKED, tagName: ' ' })).status).toBe(400);
		expect(service.applyTagToFilteredSet).not.toHaveBeenCalled();
	});
});

describe('fileSelected', () => {
	const filing = { category: 'Leisure', filed: 1, already: 1, split: 0, missed: 0 };
	const undo = { to: 'category-1', rows: [{ id: 'transaction-1', from: null, by: null }] };

	it('files the ticked rows, and hands the page what puts them back', async () => {
		service.fileSelected.mockResolvedValue({ ...filing, undo });
		const answer = await run('fileSelected', { transactionIds: TICKED, categoryId: 'category-1' });
		expect(service.fileSelected).toHaveBeenCalledExactlyOnceWith(
			'user-a',
			['transaction-1', 'transaction-2'],
			'category-1'
		);
		expect(answer).toEqual({ filing: { ...filing, undo: JSON.stringify(undo) } });
		// Its own record, posted back, is read as it was.
		await run('undoFiling', { undo: JSON.stringify(undo) });
		expect(service.undoFiling).toHaveBeenCalledExactlyOnceWith('user-a', undo);
	});

	it('offers no undo when nothing was written', async () => {
		service.fileSelected.mockResolvedValue({ ...filing, filed: 0, undo: { ...undo, rows: [] } });
		const answer = await run('fileSelected', { transactionIds: TICKED, categoryId: 'category-1' });
		expect(answer.filing).toMatchObject({ undo: '' });
	});

	it.each(Object.entries(UNREADABLE))('refuses %s whole', async (_, transactionIds) => {
		const answer = await run('fileSelected', { transactionIds, categoryId: 'category-1' });
		expect(answer.status).toBe(400);
		expect(service.fileSelected).not.toHaveBeenCalled();
	});

	it("refuses a category that is not the member's, or none", async () => {
		service.fileSelected.mockResolvedValue(null);
		expect(
			(await run('fileSelected', { transactionIds: TICKED, categoryId: 'category-of-b' })).status
		).toBe(400);
		service.fileSelected.mockClear();
		expect((await run('fileSelected', { transactionIds: TICKED })).status).toBe(400);
		expect(service.fileSelected).not.toHaveBeenCalled();
	});
});

describe('undoFiling', () => {
	it.each(['', 'null', '{}', '{"to":"category-1","rows":[]}'])('refuses %j', async (undo) => {
		expect((await run('undoFiling', { undo })).status).toBe(400);
		expect(service.undoFiling).not.toHaveBeenCalled();
	});
});

it.each(['tagSelected', 'fileSelected', 'undoFiling'] as const)(
	'%s does nothing for a visitor',
	async (name) => {
		const fields = { transactionIds: TICKED, tagName: 'Trip', categoryId: 'category-1' };
		await expect(run(name, fields, null)).rejects.toMatchObject({ status: expect.any(Number) });
		for (const fn of Object.values(service)) expect(fn).not.toHaveBeenCalled();
	}
);
