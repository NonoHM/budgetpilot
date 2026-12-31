import { describe, expect, it, vi } from 'vitest';
import { MAX_SELECTED } from '$lib/domain/transactionSelection';

vi.mock('$lib/server/db', () => ({ prisma: {} }));
const { parseFilingRecord, parseSelectedIds } = await import('./selection');

const id = (n: number) => `transaction-${n}`;

describe('parseSelectedIds', () => {
	it('reads a list, each id once', () => {
		expect(parseSelectedIds(`${id(1)},${id(2)},${id(1)}`)).toEqual([id(1), id(2)]);
	});

	it.each(['', ',', 'short', `${id(1)},`, `${id(1)}, ${id(2)}`, `${id(1)},x' OR 1=1`])(
		'refuses %j whole',
		(raw) => expect(parseSelectedIds(raw)).toBeNull()
	);

	it('refuses one more than the limit rather than leave the last out', () => {
		const ids = Array.from({ length: MAX_SELECTED }, (_, n) => id(n));
		expect(parseSelectedIds(ids.join())).toHaveLength(MAX_SELECTED);
		expect(parseSelectedIds([...ids, id(MAX_SELECTED)].join())).toBeNull();
	});
});

describe('parseFilingRecord', () => {
	const row = { id: id(1), from: null, by: null };
	const record = { to: 'category-1', rows: [row, { id: id(2), from: 'category-2', by: 'rule' }] };

	it('reads what the filing answered', () => {
		expect(parseFilingRecord(JSON.stringify(record))).toEqual(record);
	});

	it.each([
		['not JSON', '{'],
		['null', 'null'],
		['no target', JSON.stringify({ rows: [row] })],
		['no rows', JSON.stringify({ to: 'category-1', rows: [] })],
		['a row twice', JSON.stringify({ to: 'category-1', rows: [row, row] })],
		['an unknown author', JSON.stringify({ to: 'category-1', rows: [{ ...row, by: 'admin' }] })],
		['no author', JSON.stringify({ to: 'category-1', rows: [{ id: id(1), from: null }] })],
		['a name for an id', JSON.stringify({ to: 'category-1', rows: [{ ...row, from: 'Food' }] })],
		[
			'too many',
			JSON.stringify({
				to: 'category-1',
				rows: Array.from({ length: MAX_SELECTED + 1 }, (_, n) => ({ ...row, id: id(n) }))
			})
		]
	])('refuses %s', (_, raw) => expect(parseFilingRecord(raw)).toBeNull());
});
