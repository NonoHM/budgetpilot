import { env } from '$env/dynamic/private';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '$lib/server/db';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { requestEvent } from '$lib/testing/requestEvent';
import { load as importLoad } from '../../../routes/import/+page.server';
import {
	actions as importsActions,
	load as importsLoad
} from '../../../routes/imports/+page.server';
import {
	actions as transactionsActions,
	load as transactionsLoad
} from '../../../routes/transactions/+page.server';
import { readReconciliation, startOver, stateBalance } from './reconciliation';

/**
 * The soft lock on the rows a checked statement covers (#187), through the routes and on a real
 * engine: the date window and the ownership clause are the engine's to answer.
 *
 * The boundary is the claim. A row is locked exactly when deleting it moves the checked balance, so
 * each edge of the window is deleted for real and the balance is read before and after.
 */

env.RATE_LIMIT_HASH_SECRET = 'e5'.repeat(32);

if (!process.env.DATABASE_URL) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL (and DATABASE_PROVIDER for a ' +
			'server engine) to a throwaway database explicitly.'
	);
}
if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('DATABASE_URL points at dev.db. Point it at a throwaway database instead.');
}

type Line = { event: string; attributes: Record<string, unknown> };
const logged = vi.hoisted(() => [] as Line[]);
vi.mock('$lib/server/logging', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/logging')>()),
	log: (event: Line) => {
		logged.push(event);
	}
}));

let userId: string;
let otherUserId: string;
let categoryId: string;
let sequence = 0;

async function makeUser(): Promise<string> {
	const { id } = await prisma.user.create({
		data: {
			email: `statement-lock-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	});
	return id;
}

async function addRow(
	accountId: string,
	at: string,
	fields: { importBatchId?: string; amountCents?: number } = {}
): Promise<string> {
	const { id } = await prisma.transaction.create({
		data: {
			userId,
			accountId,
			categoryId,
			importBatchId: fields.importBatchId,
			date: new Date(at.includes('T') ? at : `${at}T00:00:00.000Z`),
			label: `Row ${++sequence}`,
			amountCents: BigInt(fields.amountCents ?? 1_000),
			currency: 'EUR',
			exponent: 2,
			type: 'expense',
			source: 'csv'
		},
		select: { id: true }
	});
	return id;
}

async function makeAccount(source = 'csv'): Promise<string> {
	const name = `Locked ${++sequence}`;
	const { id } = await prisma.account.create({
		data: {
			userId,
			name,
			nameKey: computeNameKey(name),
			source,
			currency: 'EUR',
			exponent: 2
		},
		select: { id: true }
	});
	return id;
}

async function makeBatch(accountId: string): Promise<string> {
	const { id } = await prisma.importBatch.create({
		data: {
			userId,
			accountId,
			source: 'csv',
			fileName: 'june.csv',
			profile: 'generic',
			rowCount: 2
		},
		select: { id: true }
	});
	return id;
}

/** Rows on 5 and 30 June, a statement on 30 June: the window runs from 5 June to the end of the 30th. */
async function checkedAccount(): Promise<{ accountId: string; first: string; last: string }> {
	const accountId = await makeAccount();
	const first = await addRow(accountId, '2026-06-05');
	const last = await addRow(accountId, '2026-06-30T21:30:00.000Z');
	expect(await stateBalance({ userId, accountId, date: '2026-06-30', balance: '100,00' })).toEqual({
		status: 'started'
	});
	return { accountId, first, last };
}

async function post(
	action: unknown,
	fields: Record<string, string>,
	as = userId
): Promise<{ status?: number; data?: Record<string, unknown>; location?: string }> {
	const body = new FormData();
	for (const [key, value] of Object.entries(fields)) body.set(key, value);
	try {
		return (await (action as (event: unknown) => Promise<unknown>)(
			requestEvent({
				locals: { user: { id: as } },
				request: new Request('http://localhost/', { method: 'POST', body })
			})
		)) as never;
	} catch (thrown) {
		return thrown as never;
	}
}

const remove = (transactionId: string, unlock = false, as = userId) =>
	post(
		transactionsActions.deleteTransaction,
		{ transactionId, ...(unlock ? { unlock: '1' } : {}) },
		as
	);
const cancel = (batchId: string, unlock = false, as = userId) =>
	post(importsActions.cancel, { batchId, ...(unlock ? { unlock: '1' } : {}) }, as);

const exists = async (id: string) => (await prisma.transaction.count({ where: { id } })) === 1;
const difference = async (accountId: string) =>
	(await readReconciliation({ userId, accountId }))?.last?.differenceCents;
const operations = () =>
	logged.map(({ event, attributes }) => [event, attributes['budgetpilot.data.operation']]);

beforeAll(async () => {
	userId = await makeUser();
	otherUserId = await makeUser();
	({ id: categoryId } = await prisma.category.create({
		data: { userId, name: 'Courses', nameKey: computeNameKey('Courses') },
		select: { id: true }
	}));
});
beforeEach(() => {
	logged.length = 0;
});

describe('one transaction', () => {
	it('is kept, and the statement named, until the delete is unlocked', async () => {
		const { accountId, first } = await checkedAccount();
		logged.length = 0;

		expect(await remove(first)).toMatchObject({
			status: 409,
			data: { deleteLocked: '2026-06-30' }
		});
		expect([await exists(first), await difference(accountId), operations()]).toEqual([true, 0, []]);

		expect(await remove(first, true)).toEqual({ deleteSuccess: true });
		expect([await exists(first), await difference(accountId)]).toEqual([false, -1_000]);
		expect(operations()).toEqual([
			['sensitive_delete', 'delete_transaction'],
			['sensitive_update', 'unlock_reconciled']
		]);
	});

	// Each edge of the window, and the balance as the oracle: locked if and only if it moves.
	it.each([
		['the day before the starting balance', '2026-06-04T23:59:59.999Z', false],
		['the last millisecond of the statement day', '2026-06-30T23:59:59.999Z', true],
		['the first millisecond after it', '2026-07-01T00:00:00.000Z', false]
	])('%s', async (_label, at, locked) => {
		const { accountId } = await checkedAccount();
		const id = await addRow(accountId, at);
		const before = await difference(accountId);

		expect((await remove(id)).status).toBe(locked ? 409 : undefined);
		await remove(id, true);
		expect((await difference(accountId)) !== before).toBe(locked);
	});

	it('locks the first covered day', async () => {
		const { first } = await checkedAccount();
		expect((await remove(first)).status).toBe(409);
	});

	it('deletes freely on an account with no statement, and once it is cleared', async () => {
		const plain = await addRow(await makeAccount(), '2026-06-05');
		expect(await remove(plain)).toEqual({ deleteSuccess: true });

		const { accountId, first } = await checkedAccount();
		await startOver({ userId, accountId });
		logged.length = 0;
		expect(await remove(first)).toEqual({ deleteSuccess: true });
		expect(operations()).toEqual([['sensitive_delete', 'delete_transaction']]);
	});

	// Only a hand-edited backup puts a statement there, and no screen could clear it.
	it('never locks an account that has no statement screen', async () => {
		const accountId = await makeAccount('manual');
		const id = await addRow(accountId, '2026-06-05');
		await prisma.account.update({
			where: { id: accountId },
			data: {
				openingDate: new Date('2026-06-01T00:00:00.000Z'),
				openingBalanceCents: 0,
				statementDate: new Date('2026-06-30T00:00:00.000Z'),
				statementBalanceCents: 0
			}
		});
		expect(await remove(id)).toEqual({ deleteSuccess: true });
	});

	it('logs no unlock for a row that was not locked', async () => {
		const plain = await addRow(await makeAccount(), '2026-06-05');
		await remove(plain, true);
		expect(operations()).toEqual([['sensitive_delete', 'delete_transaction']]);
	});

	// The refusal must not say that another member's row exists, nor which statement covers it.
	it("answers another member's locked row as not found, unlocked or not", async () => {
		const { first } = await checkedAccount();
		for (const unlock of [false, true]) {
			const answer = await remove(first, unlock, otherUserId);
			expect([answer.status, Object.keys(answer.data ?? {})]).toEqual([404, ['deleteError']]);
		}
		expect(await exists(first)).toBe(true);
	});

	it('says on the opened transaction which statement covers it', async () => {
		const { accountId, last } = await checkedAccount();
		const later = await addRow(accountId, '2026-07-02');
		const locked = async (id: string) => {
			const data = (await transactionsLoad(
				requestEvent({
					locals: { user: { id: userId } },
					url: new URL(`http://localhost/transactions?selected=${id}`)
				})
			)) as { selectedTransaction: { lockedBy: string | null } };
			return data.selectedTransaction.lockedBy;
		};
		expect([await locked(last), await locked(later)]).toEqual(['2026-06-30', null]);
	});
});

describe('an import', () => {
	async function checkedImport() {
		const accountId = await makeAccount();
		const batchId = await makeBatch(accountId);
		const inside = await addRow(accountId, '2026-06-05', { importBatchId: batchId });
		await stateBalance({ userId, accountId, date: '2026-06-30', balance: '100,00' });
		const outside = await addRow(accountId, '2026-07-02', { importBatchId: batchId });
		logged.length = 0;
		return { accountId, batchId, inside, outside };
	}

	it('is kept whole, and the locked rows counted, until the delete is unlocked', async () => {
		const { batchId, inside, outside } = await checkedImport();

		expect(await cancel(batchId)).toMatchObject({ status: 409, data: { lockedRows: 1 } });
		expect([await exists(inside), await exists(outside), operations()]).toEqual([true, true, []]);

		expect((await cancel(batchId, true)).location).toBe('/imports?cancelled=1');
		expect([await exists(inside), await exists(outside)]).toEqual([false, false]);
		expect(operations()).toEqual([
			['sensitive_delete', 'import_cancel'],
			['sensitive_update', 'unlock_reconciled']
		]);
	});

	it('deletes freely when no row is covered', async () => {
		const accountId = await makeAccount();
		const batchId = await makeBatch(accountId);
		await addRow(accountId, '2026-06-05', { importBatchId: batchId });
		logged.length = 0;
		expect((await cancel(batchId)).location).toBe('/imports?cancelled=1');
		expect(operations()).toEqual([['sensitive_delete', 'import_cancel']]);
	});

	it("answers another member's locked import as not found", async () => {
		const { batchId, inside } = await checkedImport();
		expect((await cancel(batchId, false, otherUserId)).status).toBe(404);
		expect((await cancel(batchId, true, otherUserId)).status).toBe(404);
		expect(await exists(inside)).toBe(true);
	});

	it('shows the count on the imports list and on the correction notice', async () => {
		const { accountId, batchId } = await checkedImport();
		const free = await makeBatch(accountId);
		await addRow(accountId, '2026-07-03', { importBatchId: free });
		const { batches } = (await importsLoad(
			requestEvent({
				locals: { user: { id: userId } },
				url: new URL('http://localhost/imports')
			})
		)) as { batches: { id: string; lockedRows: number }[] };
		const shown = (id: string) => batches.find((batch) => batch.id === id)?.lockedRows;
		expect([shown(batchId), shown(free)]).toEqual([1, 0]);

		const mapping = await prisma.columnMapping.create({
			data: { userId, fingerprint: crypto.randomUUID(), columnCount: 3 },
			select: { id: true }
		});
		await prisma.importBatch.update({
			where: { id: batchId },
			data: { columnMappingId: mapping.id }
		});
		const { correction } = (await importLoad(
			requestEvent({
				locals: { user: { id: userId } },
				url: new URL(`http://localhost/import?correct=${mapping.id}&batch=${batchId}`)
			})
		)) as { correction: { lockedRows: number } };
		expect(correction.lockedRows).toBe(1);
	});
});

// What stays open, because it cannot move the balance: the sum reads the type, the amount and the
// date, never the category, the nature, the tags or the split.
describe('everything that cannot move the balance stays open', () => {
	it.each([
		['category', 'saveManualCategory', { manualCategory: 'Courses' }],
		['nature', 'saveManualNature', { manualNature: 'transfer' }],
		['tags', 'saveTags', { tags: 'Vacances' }],
		['note', 'saveNote', { note: 'Vacances' }]
	])('%s', async (_label, action, fields) => {
		const { accountId, first } = await checkedAccount();
		const answer = await post(transactionsActions[action as keyof typeof transactionsActions], {
			transactionId: first,
			...(fields as Record<string, string>)
		});
		expect(answer.status).toBeUndefined();
		expect(await difference(accountId)).toBe(0);
	});
});
