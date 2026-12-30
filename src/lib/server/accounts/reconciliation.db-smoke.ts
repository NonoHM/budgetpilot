import { env } from '$env/dynamic/private';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { applyKindSign, getTransactionKind } from '$lib/domain/transaction';
import { prisma } from '$lib/server/db';
import { EVENT } from '$lib/server/logging/names';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { load as settingsLoad } from '../../../routes/settings/+page.server';
import { loadTransferProposalView } from '$lib/server/transactions/transferPairs';
import { adjustGap, readReconciliation, startOver, stateBalance } from './reconciliation';
import { requestEvent } from '$lib/testing/requestEvent';

/**
 * An account's statement against its rows (#187), on a real engine: the engine decides the sums, the
 * date window, the ownership clause and the write guard, and a fake would answer all four as told.
 *
 * The figure the suite turns on is a SIGN. An imported expense is stored as a positive magnitude
 * with `type: 'expense'`, a manual one as a negative number, so a plain SUM of the column is wrong
 * on the first import and right on hand-typed rows.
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
	const user = await prisma.user.create({
		data: {
			email: `reconciliation-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	});
	return user.id;
}

async function makeAccount(
	fields: { currency?: string; exponent?: number; source?: string } = {}
): Promise<string> {
	const name = `Account ${++sequence}`;
	const account = await prisma.account.create({
		data: {
			userId,
			name,
			nameKey: computeNameKey(name),
			source: fields.source ?? 'csv',
			currency: fields.currency ?? 'EUR',
			exponent: fields.exponent ?? 2
		},
		select: { id: true }
	});
	return account.id;
}

async function addRow(
	accountId: string,
	at: string,
	amountCents: number,
	type: string | null,
	fields: { currency?: string; exponent?: number } = {}
): Promise<void> {
	await prisma.transaction.create({
		data: {
			userId,
			accountId,
			categoryId,
			date: new Date(at.includes('T') ? at : `${at}T00:00:00.000Z`),
			label: `Row ${++sequence}`,
			amountCents: BigInt(amountCents),
			currency: fields.currency ?? 'EUR',
			exponent: fields.exponent ?? 2,
			type,
			source: 'csv'
		}
	});
}

/** Field by field: an extended-client row carries a symbol key that `toEqual` reads (#1478). */
async function stored(accountId: string) {
	const row = await prisma.account.findUniqueOrThrow({
		where: { id: accountId },
		select: {
			openingDate: true,
			openingBalanceCents: true,
			statementDate: true,
			statementBalanceCents: true
		}
	});
	const { openingDate, openingBalanceCents, statementDate, statementBalanceCents } = row;
	return { openingDate, openingBalanceCents, statementDate, statementBalanceCents };
}

const EMPTY = {
	openingDate: null,
	openingBalanceCents: null,
	statementDate: null,
	statementBalanceCents: null
};

const state = (accountId: string, date: string, balance: string, as = userId) =>
	stateBalance({ userId: as, accountId, date, balance });

beforeAll(async () => {
	userId = await makeUser();
	otherUserId = await makeUser();
	({ id: categoryId } = await prisma.category.create({
		data: { userId, name: 'Courses', nameKey: computeNameKey('Courses') },
		select: { id: true }
	}));
});

/** 1000 in, 300 out imported (a positive magnitude), 50 out typed by hand (signed): 650. */
async function accountWithMixedRows(): Promise<string> {
	const accountId = await makeAccount();
	await addRow(accountId, '2026-01-05', 100_000, 'income');
	await addRow(accountId, '2026-01-10', 30_000, 'expense');
	await addRow(accountId, '2026-01-12', -5_000, 'expense');
	return accountId;
}

describe('the first statement records a starting balance', () => {
	it('sets the opening to what the rows leave over, counting an imported expense as money out', async () => {
		const accountId = await accountWithMixedRows();

		expect(await state(accountId, '2026-01-31', '800,00')).toEqual({ status: 'started' });
		expect(await stored(accountId)).toMatchObject({
			openingDate: new Date('2026-01-05T00:00:00.000Z'),
			// 800 - (1000 - 300 - 50). A plain SUM would leave -250.
			openingBalanceCents: 15_000,
			statementDate: new Date('2026-01-31T00:00:00.000Z'),
			statementBalanceCents: 80_000
		});
	});

	it('opens an account with no row up to that day on the day after, at the stated balance', async () => {
		const accountId = await makeAccount();

		expect(await state(accountId, '2026-01-31', '-12,34')).toEqual({ status: 'started' });
		expect(await stored(accountId)).toMatchObject({
			openingDate: new Date('2026-02-01T00:00:00.000Z'),
			openingBalanceCents: -1_234,
			statementBalanceCents: -1_234
		});
	});

	it('is not moved by history imported later, dated before the opening', async () => {
		const accountId = await accountWithMixedRows();
		await state(accountId, '2026-01-31', '800,00');
		await addRow(accountId, '2025-12-20', 40_000, 'expense');

		expect(await state(accountId, '2026-02-28', '800,00')).toEqual({ status: 'matched' });
	});
});

describe('a later statement is compared with the rows', () => {
	it('matches when the rows account for it, and moves the last statement', async () => {
		const accountId = await accountWithMixedRows();
		await state(accountId, '2026-01-31', '800,00');
		await addRow(accountId, '2026-02-10', 20_000, 'expense');

		expect(await state(accountId, '2026-02-28', '600,00')).toEqual({ status: 'matched' });
		expect(await stored(accountId)).toMatchObject({
			openingBalanceCents: 15_000,
			statementDate: new Date('2026-02-28T00:00:00.000Z'),
			statementBalanceCents: 60_000
		});
	});

	it('counts a row late on the statement day, and not one on the day after', async () => {
		const accountId = await accountWithMixedRows();
		await state(accountId, '2026-01-31', '800,00');
		await addRow(accountId, '2026-02-28T23:59:59.999Z', 10_000, 'expense');
		await addRow(accountId, '2026-03-01', 7_000, 'expense');

		expect(await state(accountId, '2026-02-28', '700,00')).toEqual({ status: 'matched' });
	});

	it('returns the gap and its rows, and writes nothing', async () => {
		const accountId = await accountWithMixedRows();
		await state(accountId, '2026-01-31', '800,00');
		await addRow(accountId, '2026-02-10', 20_000, 'expense');
		await addRow(accountId, '2026-02-12', 5_000, 'income');
		const before = await stored(accountId);

		const result = await state(accountId, '2026-02-28', '640,00');

		expect(result).toMatchObject({
			status: 'gap',
			statementCents: 64_000,
			computedCents: 65_000,
			differenceCents: -1_000,
			earlierDifferenceCents: 0,
			from: '2026-02-01',
			rowCount: 2
		});
		// Newest first, each amount carrying its direction.
		expect(result.status === 'gap' && result.rows.map((row) => row.amountCents)).toEqual([
			5_000, -20_000
		]);
		expect(await stored(accountId)).toEqual(before);
	});

	it('says how much of a gap was there before the last statement', async () => {
		const accountId = await accountWithMixedRows();
		await state(accountId, '2026-01-31', '800,00');
		await addRow(accountId, '2026-01-20', 3_000, 'expense');

		expect(await state(accountId, '2026-02-28', '800,00')).toMatchObject({
			status: 'gap',
			differenceCents: 3_000,
			earlierDifferenceCents: 3_000
		});
	});

	it('is replayed with the same result', async () => {
		const accountId = await accountWithMixedRows();
		await state(accountId, '2026-01-31', '800,00');
		const before = await stored(accountId);

		expect(await state(accountId, '2026-01-31', '800,00')).toEqual({ status: 'matched' });
		expect(await stored(accountId)).toEqual(before);
	});
});

describe('what the screen is told', () => {
	it('gets the starting balance, which only a member can tell is implausible', async () => {
		const accountId = await accountWithMixedRows();
		await state(accountId, '2026-01-31', '800,00');
		expect((await readReconciliation({ userId, accountId }))?.openingCents).toBe(15_000);
	});

	it('lists the newest hundred rows of a longer gap, and counts them all', async () => {
		const accountId = await makeAccount();
		await state(accountId, '2026-01-31', '0,00');
		await prisma.transaction.createMany({
			data: Array.from({ length: 101 }, (_, index) => ({
				userId,
				accountId,
				categoryId,
				date: new Date(`2026-02-${index === 0 ? '01' : '02'}T00:00:00.000Z`),
				label: index === 0 ? 'OLDEST' : `Row ${index}`,
				amountCents: 100n,
				currency: 'EUR',
				exponent: 2,
				type: 'income',
				source: 'csv'
			}))
		});
		const result = await state(accountId, '2026-02-28', '0,00');
		if (result.status !== 'gap') throw new Error(result.status);
		expect([result.rowCount, result.rows.length]).toEqual([101, 3]);
		expect(result.rows.some((row) => row.label === 'OLDEST')).toBe(false);
	});
});

describe('what is refused, and why', () => {
	it.each([
		['2026-02-30', '1,00', 'date'],
		['', '1,00', 'date'],
		['2999-01-01', '1,00', 'date-future'],
		['2026-01-31', '', 'balance'],
		['2026-01-31', 'abc', 'balance'],
		['2026-01-31', '1,2345', 'balance']
	])('refuses %s with %s as %s', async (date, balance, reason) => {
		const accountId = await makeAccount();

		expect(await state(accountId, date, balance)).toEqual({ status: 'refused', reason });
		expect(await stored(accountId)).toMatchObject(EMPTY);
	});

	it('refuses a day before the last statement', async () => {
		const accountId = await makeAccount();
		await state(accountId, '2026-01-31', '10,00');

		expect(await state(accountId, '2026-01-30', '10,00')).toEqual({
			status: 'refused',
			reason: 'date-before-last'
		});
	});

	it('does not add another currency at one for one', async () => {
		const accountId = await accountWithMixedRows();
		await addRow(accountId, '2026-01-15', 1_000, 'expense', { currency: 'GBP' });

		expect(await state(accountId, '2026-01-31', '800,00')).toEqual({
			status: 'refused',
			reason: 'other-currency'
		});
		expect(await stored(accountId)).toMatchObject(EMPTY);
	});

	it('rescales a row of the same currency stored at another exponent', async () => {
		const accountId = await makeAccount({ currency: 'JPY', exponent: 0 });
		await addRow(accountId, '2026-01-05', 150_000, 'income', { currency: 'JPY', exponent: 2 });

		expect(await state(accountId, '2026-01-31', '2000')).toEqual({ status: 'started' });
		expect(await stored(accountId)).toMatchObject({ openingBalanceCents: 500 });
	});

	it('refuses the account that holds hand-typed transactions', async () => {
		const accountId = await makeAccount({ source: 'manual' });

		expect(await state(accountId, '2026-01-31', '1,00')).toEqual({
			status: 'refused',
			reason: 'not-found'
		});
		expect(await readReconciliation({ userId, accountId })).toBeNull();
	});
});

describe('sums no number holds', () => {
	const HUGE = Number.MAX_SAFE_INTEGER;

	it('refuses a first statement instead of failing', async () => {
		const accountId = await makeAccount();
		await addRow(accountId, '2026-01-05', HUGE, 'income');
		await addRow(accountId, '2026-01-06', HUGE, 'income');
		expect((await state(accountId, '2026-01-31', '1,00')).status).toBe('refused');
		expect(await stored(accountId)).toEqual(EMPTY);
	});

	it('refuses a starting balance it could not read back', async () => {
		const accountId = await makeAccount();
		await addRow(accountId, '2026-01-05', HUGE, 'expense');
		expect((await state(accountId, '2026-01-31', '1,00')).status).toBe('refused');
		expect(await stored(accountId)).toEqual(EMPTY);
	});

	it('leaves the last statement readable, its difference unknown', async () => {
		const accountId = await makeAccount();
		await state(accountId, '2026-01-31', '1,00');
		await prisma.account.update({
			where: { id: accountId },
			data: { openingDate: new Date('2026-01-01T00:00:00.000Z') }
		});
		await addRow(accountId, '2026-01-05', HUGE, 'income');
		await addRow(accountId, '2026-01-06', HUGE, 'income');
		expect((await readReconciliation({ userId, accountId }))?.last?.differenceCents).toBeNull();
	});
});

describe('ownership', () => {
	it('answers another member as it answers an unknown id, and writes nothing', async () => {
		const accountId = await accountWithMixedRows();
		await state(accountId, '2026-01-31', '800,00');
		const before = await stored(accountId);

		expect(await readReconciliation({ userId: otherUserId, accountId })).toBeNull();
		expect(await state(accountId, '2026-01-31', '800,00', otherUserId)).toEqual({
			status: 'refused',
			reason: 'not-found'
		});
		expect(await startOver({ userId: otherUserId, accountId })).toBe(false);
		expect(await stored(accountId)).toEqual(before);
	});
});

describe('two statements at once', () => {
	it('keeps one starting balance, consistent with its own statement', async () => {
		const accountId = await makeAccount();

		const results = await Promise.all([
			state(accountId, '2026-01-31', '10,00'),
			state(accountId, '2026-01-31', '20,00')
		]);

		// The loser sees the winner's row, or lost the guarded write. Never two starts.
		expect(results.filter((result) => result.status === 'started')).toHaveLength(1);
		const row = await stored(accountId);
		expect(row.openingBalanceCents).toBe(row.statementBalanceCents);
	});
});

describe('reading the last statement back', () => {
	it('has none before the first', async () => {
		const accountId = await makeAccount();

		expect(await readReconciliation({ userId, accountId })).toMatchObject({
			id: accountId,
			currency: 'EUR',
			exponent: 2,
			last: null,
			synced: null
		});
	});

	it('recomputes the difference when a row under it changes', async () => {
		const accountId = await accountWithMixedRows();
		await state(accountId, '2026-01-31', '800,00');
		expect((await readReconciliation({ userId, accountId }))?.last).toEqual({
			date: '2026-01-31',
			balanceCents: 80_000,
			differenceCents: 0
		});

		await addRow(accountId, '2026-01-20', 2_500, 'expense');

		expect((await readReconciliation({ userId, accountId }))?.last).toEqual({
			date: '2026-01-31',
			balanceCents: 80_000,
			differenceCents: 2_500
		});
	});

	it('says the difference is unknown once a row in another currency arrives', async () => {
		const accountId = await accountWithMixedRows();
		await state(accountId, '2026-01-31', '800,00');
		await addRow(accountId, '2026-01-20', 2_500, 'expense', { currency: 'GBP' });

		expect((await readReconciliation({ userId, accountId }))?.last?.differenceCents).toBeNull();
	});

	it('offers the balance the bank sent', async () => {
		const accountId = await makeAccount();
		await prisma.account.update({
			where: { id: accountId },
			data: { syncedBalanceDate: new Date('2026-02-03T00:00:00.000Z'), syncedBalanceCents: 4_200n }
		});

		expect((await readReconciliation({ userId, accountId }))?.synced).toEqual({
			date: '2026-02-03',
			balanceCents: 4_200
		});
	});
});

describe('the accounts list', () => {
	it('carries each account its own last statement', async () => {
		const accountId = await accountWithMixedRows();
		const without = await makeAccount();
		await state(accountId, '2026-01-31', '800,00');
		await addRow(accountId, '2026-01-20', 2_500, 'expense');

		const data = (await settingsLoad(
			requestEvent({
				cookies: { get: () => undefined },
				locals: { user: { id: userId, email: 'x@budgetpilot.invalid', role: 'USER' } },
				url: new URL('http://localhost/settings?view=data')
			})
		)) as unknown as { accounts: { id: string; lastStatement: unknown }[] };

		const byId = new Map(data.accounts.map((row) => [row.id, row.lastStatement]));
		expect(byId.get(accountId)).toEqual({
			date: '2026-01-31',
			balanceCents: 80_000,
			differenceCents: 2_500
		});
		expect(byId.get(without)).toBeNull();
	});
});

describe('starting over', () => {
	it('clears the four columns and keeps every transaction', async () => {
		const accountId = await accountWithMixedRows();
		await state(accountId, '2026-01-31', '800,00');

		expect(await startOver({ userId, accountId })).toBe(true);
		expect(await stored(accountId)).toMatchObject(EMPTY);
		expect(await prisma.transaction.count({ where: { accountId } })).toBe(3);
		// Replayed after a cut: same end state, same answer.
		expect(await startOver({ userId, accountId })).toBe(true);
	});
});

describe('the engine sums what the screens show', () => {
	it('agrees with applyKindSign row by row, over every sign and type', async () => {
		const accountId = await makeAccount();
		const rows = [1_100, -1_300].flatMap((amountCents) =>
			['income', 'expense', null, 'other'].map((type, index) => ({
				amountCents: amountCents * (index + 1),
				type
			}))
		);
		for (const row of rows) await addRow(accountId, '2026-01-05', row.amountCents, row.type);
		const shown = rows.reduce(
			(sum, row) => sum + applyKindSign(row.amountCents, getTransactionKind(row)),
			0
		);

		await state(accountId, '2026-01-31', '0');

		expect(rows).toHaveLength(8);
		expect((await stored(accountId)).openingBalanceCents).toBe(0 - shown);
	});
});

describe('an adjustment closes a gap', () => {
	const LABEL = 'Statement adjustment';
	const adjust = (
		accountId: string,
		date: string,
		balance: string,
		differenceCents: number,
		as = userId
	) => adjustGap({ userId: as, accountId, date, balance, differenceCents, label: LABEL });
	const ids = async (accountId: string) =>
		(
			await prisma.transaction.findMany({
				where: { accountId },
				orderBy: { id: 'asc' },
				select: { id: true, amountCents: true }
			})
		).map(({ id, amountCents }) => `${id}:${amountCents}`);

	/** A statement at 800 on 31 January, then 200 out: 600 on 28 February. */
	async function accountWithLaterRow(): Promise<string> {
		const accountId = await accountWithMixedRows();
		await state(accountId, '2026-01-31', '800,00');
		await addRow(accountId, '2026-02-10', 20_000, 'expense');
		return accountId;
	}

	it.each([
		['out', '590,00', -1_000, 'expense'],
		['in', '612,34', 1_234, 'income']
	])(
		'adds one row of money %s, dated on the statement day, and records the statement',
		async (_, balance, difference, type) => {
			const accountId = await accountWithLaterRow();
			const before = await ids(accountId);

			const result = await adjust(accountId, '2026-02-28', balance, difference);

			if (result.status !== 'adjusted') throw new Error(JSON.stringify(result));
			const row = await prisma.transaction.findUniqueOrThrow({
				where: { id: result.transactionId },
				include: { category: { select: { name: true, userId: true } } }
			});
			expect({
				userId: row.userId,
				accountId: row.accountId,
				date: row.date.toISOString(),
				label: row.label,
				amountCents: Number(row.amountCents),
				type: row.type,
				source: row.source,
				currency: row.currency,
				exponent: row.exponent,
				dedupeKeyHash: row.dedupeKeyHash,
				category: row.category.name,
				categoryOwner: row.category.userId
			}).toEqual({
				userId,
				accountId,
				date: '2026-02-28T00:00:00.000Z',
				label: LABEL,
				amountCents: difference,
				type,
				source: 'adjustment',
				currency: 'EUR',
				exponent: 2,
				dedupeKeyHash: null,
				category: UNCLASSIFIED_CATEGORY,
				categoryOwner: userId
			});
			// The rows that were there keep their amount: an adjustment adds, it never corrects.
			const after = await ids(accountId);
			expect(after).toHaveLength(before.length + 1);
			expect(after).toEqual(expect.arrayContaining(before));
			expect((await readReconciliation({ userId, accountId }))?.last).toMatchObject({
				date: '2026-02-28',
				differenceCents: 0
			});
		}
	);

	it('writes the amount in the currency and exponent of the account', async () => {
		const accountId = await makeAccount({ currency: 'JPY', exponent: 0 });
		await addRow(accountId, '2026-01-05', 1_000, 'income', { currency: 'JPY', exponent: 0 });
		await state(accountId, '2026-01-31', '1000');

		const result = await adjust(accountId, '2026-02-28', '1500', 500);

		if (result.status !== 'adjusted') throw new Error(JSON.stringify(result));
		const row = await prisma.transaction.findUniqueOrThrow({ where: { id: result.transactionId } });
		expect([row.currency, row.exponent, Number(row.amountCents)]).toEqual(['JPY', 0, 500]);
	});

	it('answers a replay with a match and no second row', async () => {
		const accountId = await accountWithLaterRow();
		await adjust(accountId, '2026-02-28', '590,00', -1_000);
		const before = await ids(accountId);

		expect(await adjust(accountId, '2026-02-28', '590,00', -1_000)).toEqual({ status: 'matched' });
		expect(await ids(accountId)).toEqual(before);
	});

	it('writes one row for two clicks at once', async () => {
		const accountId = await accountWithLaterRow();
		const before = await ids(accountId);

		const results = await Promise.all(
			[1, 2, 3, 4].map(() => adjust(accountId, '2026-02-28', '590,00', -1_000))
		);

		// The clicks that lost are told what the first one did, never that something went wrong.
		expect(results.map(({ status }) => status).sort()).toEqual([
			'adjusted',
			'matched',
			'matched',
			'matched'
		]);
		expect(await ids(accountId)).toHaveLength(before.length + 1);
	});

	// The day already recorded: the four columns hold the same values after the write as before it,
	// so the guard on them lets every click through and only the sum read under the lock refuses.
	it('writes one row for two clicks at once on the statement already recorded', async () => {
		const accountId = await accountWithMixedRows();
		await state(accountId, '2026-01-31', '800,00');
		await addRow(accountId, '2026-01-20', 3_000, 'expense');
		const before = await ids(accountId);

		const results = await Promise.all(
			[1, 2, 3, 4].map(() => adjust(accountId, '2026-01-31', '800,00', 3_000))
		);

		expect(results.map(({ status }) => status).sort()).toEqual([
			'adjusted',
			'matched',
			'matched',
			'matched'
		]);
		expect(await ids(accountId)).toHaveLength(before.length + 1);
	});

	it('refuses a difference that is no longer the one shown, and writes nothing', async () => {
		const accountId = await accountWithLaterRow();
		await addRow(accountId, '2026-02-15', 500, 'expense');
		const before = [await ids(accountId), await stored(accountId)];

		expect(await adjust(accountId, '2026-02-28', '590,00', -1_000)).toEqual({
			status: 'refused',
			reason: 'conflict'
		});
		expect([await ids(accountId), await stored(accountId)]).toEqual(before);
	});

	it('refuses an account that has no statement to compare with', async () => {
		const accountId = await accountWithMixedRows();
		const before = await ids(accountId);

		expect(await adjust(accountId, '2026-01-31', '800,00', 15_000)).toEqual({
			status: 'refused',
			reason: 'conflict'
		});
		expect(await ids(accountId)).toEqual(before);
	});

	it('answers another member as it answers an unknown id, and writes nothing', async () => {
		const accountId = await accountWithLaterRow();
		const before = [await ids(accountId), await stored(accountId)];

		for (const [id, as] of [
			[accountId, otherUserId],
			['unknown', userId]
		])
			expect(await adjust(id, '2026-02-28', '590,00', -1_000, as)).toEqual({
				status: 'refused',
				reason: 'not-found'
			});
		expect([await ids(accountId), await stored(accountId)]).toEqual(before);
	});

	it('is not offered on a day before the first transaction, where no row would count', async () => {
		const accountId = await makeAccount();
		await state(accountId, '2026-01-31', '10,00');
		const before = await stored(accountId);

		expect(await state(accountId, '2026-01-31', '12,00')).toMatchObject({
			status: 'gap',
			differenceCents: 200,
			adjustable: false
		});
		expect(await adjust(accountId, '2026-01-31', '12,00', 200)).toEqual({
			status: 'refused',
			reason: 'not-adjustable'
		});
		expect([await ids(accountId), await stored(accountId)]).toEqual([[], before]);
	});

	it('is offered up to the largest amount a transaction may hold', async () => {
		const accountId = await makeAccount();
		await state(accountId, '2026-01-31', '0,00');

		expect(await state(accountId, '2026-02-28', '10000000000,00')).toMatchObject({
			adjustable: true
		});
		expect(await state(accountId, '2026-02-28', '10000000000,01')).toMatchObject({
			adjustable: false
		});
		expect(await adjust(accountId, '2026-02-28', '10000000000,01', 1_000_000_000_001)).toEqual({
			status: 'refused',
			reason: 'not-adjustable'
		});
	});

	it('never moves the last statement back from a screen left open', async () => {
		const accountId = await accountWithLaterRow();
		expect(await state(accountId, '2026-02-15', '590,00')).toMatchObject({
			differenceCents: -1_000
		});
		await state(accountId, '2026-02-28', '600,00');
		const before = [await ids(accountId), await stored(accountId)];

		expect(await adjust(accountId, '2026-02-15', '590,00', -1_000)).toEqual({
			status: 'refused',
			reason: 'date-before-last'
		});
		expect([await ids(accountId), await stored(accountId)]).toEqual(before);
	});

	describe('once the missing row comes in', () => {
		async function adjustedThenImported() {
			const accountId = await accountWithLaterRow();
			const before = await ids(accountId);
			const added = await adjust(accountId, '2026-02-28', '590,00', -1_000);
			if (added.status !== 'adjusted') throw new Error(added.status);
			await addRow(accountId, '2026-02-20', 1_000, 'expense');
			return { accountId, rows: before.length + 1, adjustmentId: added.transactionId };
		}
		const remove = (accountId: string, removeId: string, as = userId) =>
			adjustGap({
				userId: as,
				accountId,
				date: '2026-02-28',
				balance: '590,00',
				differenceCents: 1_000,
				label: LABEL,
				removeId
			});

		it('shows the difference again, and names the adjustment to remove', async () => {
			const { accountId, adjustmentId } = await adjustedThenImported();
			expect((await readReconciliation({ userId, accountId }))?.last?.differenceCents).toBe(1_000);
			expect(await state(accountId, '2026-02-28', '590,00')).toMatchObject({
				differenceCents: 1_000,
				adjustable: true,
				standing: {
					ids: [adjustmentId],
					removable: { id: adjustmentId, date: '2026-02-28', amountCents: -1_000 }
				}
			});
		});

		it('removes that adjustment instead of adding a second one, once', async () => {
			const { accountId, adjustmentId, rows } = await adjustedThenImported();

			const results = await Promise.all([1, 2, 3].map(() => remove(accountId, adjustmentId)));

			expect(results.map(({ status }) => status).sort()).toEqual(['matched', 'matched', 'removed']);
			const left = await ids(accountId);
			expect(left).toHaveLength(rows);
			expect(left.some((row) => row.startsWith(adjustmentId))).toBe(false);
			expect((await readReconciliation({ userId, accountId }))?.last?.differenceCents).toBe(0);
		});

		// Same amount, same account: only the source tells the member's own row from the app's.
		it('removes nothing but an adjustment of this account and this member', async () => {
			const { accountId, adjustmentId } = await adjustedThenImported();
			const other = await adjustedThenImported();
			const own = await prisma.transaction.create({
				data: {
					userId,
					accountId,
					categoryId,
					date: new Date('2026-02-20T00:00:00.000Z'),
					label: 'OWN',
					amountCents: -1_000n,
					currency: 'EUR',
					exponent: 2,
					type: 'expense',
					source: 'manual'
				}
			});
			await addRow(accountId, '2026-02-21', 1_000, 'income');
			const before = [await ids(accountId), await ids(other.accountId), await stored(accountId)];

			for (const id of [own.id, other.adjustmentId, 'unknown']) {
				expect(await remove(accountId, id)).toEqual({ status: 'refused', reason: 'conflict' });
			}
			expect(await remove(accountId, adjustmentId, otherUserId)).toEqual({
				status: 'refused',
				reason: 'not-found'
			});
			expect([await ids(accountId), await ids(other.accountId), await stored(accountId)]).toEqual(
				before
			);
		});

		it('logs a posted id that is no transaction of this member, and only that', async () => {
			const { accountId } = await adjustedThenImported();
			const foreign = await prisma.transaction.create({
				data: {
					userId: otherUserId,
					accountId: (
						await prisma.account.create({
							data: {
								userId: otherUserId,
								name: 'Theirs',
								nameKey: computeNameKey('Theirs'),
								source: 'csv',
								currency: 'EUR',
								exponent: 2
							}
						})
					).id,
					categoryId: (
						await prisma.category.create({
							data: { userId: otherUserId, name: 'Else', nameKey: computeNameKey('Else') }
						})
					).id,
					date: new Date('2026-02-20T00:00:00.000Z'),
					label: 'FOREIGN',
					amountCents: -1_000n,
					currency: 'EUR',
					exponent: 2,
					type: 'expense',
					source: 'adjustment'
				}
			});
			const own = await prisma.transaction.findFirstOrThrow({
				where: { userId, accountId, source: 'csv' }
			});
			const refusals = async (id: string) => {
				logged.length = 0;
				await remove(accountId, id);
				return logged.map(({ event, attributes }) => [
					event,
					attributes['budgetpilot.authz.reference']
				]);
			};
			const line = [EVENT.authzFail, 'transaction'];

			expect(await refusals(foreign.id)).toEqual([line]);
			expect(await refusals('unknown')).toEqual([line]);
			expect(await refusals(own.id)).toEqual([]);
		});

		it('offers no removal while the adjustment is still needed', async () => {
			const accountId = await accountWithLaterRow();
			await adjust(accountId, '2026-02-28', '590,00', -1_000);
			expect(await state(accountId, '2026-03-31', '580,00')).toMatchObject({
				differenceCents: -1_000,
				adjustable: true,
				standing: null
			});
		});

		// The amount fits, but the last statement still balances: nothing the adjustment stood for
		// has come in, and removing it would take a real difference out of February.
		it.each([
			['out', '590,00', -1_000],
			['in', '610,00', 1_000]
		])(
			'offers no removal of money %s for a later difference that happens to be its opposite',
			async (_, balance, difference) => {
				const accountId = await accountWithLaterRow();
				await adjust(accountId, '2026-02-28', balance, difference);
				expect(await state(accountId, '2026-03-31', '600,00')).toMatchObject({
					differenceCents: -difference,
					earlierDifferenceCents: 0,
					adjustable: true,
					standing: null
				});
			}
		);

		// Money that came in on the other side: the adjustment stands for something else.
		it('offers another adjustment when the one standing goes the same way', async () => {
			const accountId = await accountWithLaterRow();
			await adjust(accountId, '2026-02-28', '590,00', -1_000);
			await addRow(accountId, '2026-02-20', 600, 'income');
			expect(await state(accountId, '2026-02-28', '590,00')).toMatchObject({
				differenceCents: -600,
				adjustable: true,
				standing: null
			});
		});

		it('points to the adjustment, with none to remove, when only part of the money comes in', async () => {
			const accountId = await accountWithLaterRow();
			const added = await adjust(accountId, '2026-02-28', '590,00', -1_000);
			if (added.status !== 'adjusted') throw new Error(added.status);
			await addRow(accountId, '2026-02-20', 600, 'expense');

			expect(await state(accountId, '2026-02-28', '590,00')).toMatchObject({
				differenceCents: 600,
				adjustable: true,
				standing: { ids: [added.transactionId], removable: null }
			});

			// Without the first one, a single adjustment is left to add.
			await prisma.transaction.delete({ where: { id: added.transactionId } });
			expect(await state(accountId, '2026-02-28', '590,00')).toMatchObject({
				differenceCents: -400,
				adjustable: true,
				standing: null
			});
		});

		it('names every adjustment to look at when the money for two of them comes in together', async () => {
			const accountId = await accountWithLaterRow();
			const february = await adjust(accountId, '2026-02-28', '590,00', -1_000);
			const march = await adjust(accountId, '2026-03-31', '585,00', -500);
			if (february.status !== 'adjusted' || march.status !== 'adjusted') throw new Error();
			await addRow(accountId, '2026-02-20', 1_000, 'expense');
			await addRow(accountId, '2026-03-20', 500, 'expense');

			expect(await state(accountId, '2026-03-31', '585,00')).toMatchObject({
				differenceCents: 1_500,
				standing: { ids: [february.transactionId, march.transactionId], removable: null }
			});
		});

		it('offers no removal that would leave another difference open', async () => {
			const { accountId, adjustmentId } = await adjustedThenImported();
			expect(await state(accountId, '2026-03-31', '587,00')).toMatchObject({
				differenceCents: 700,
				earlierDifferenceCents: 1_000,
				standing: { ids: [adjustmentId], removable: null }
			});
		});

		it('offers no removal when the amount fits the whole difference but not what came in', async () => {
			const accountId = await accountWithLaterRow();
			await adjust(accountId, '2026-02-28', '593,00', -700);
			await addRow(accountId, '2026-02-20', 1_000, 'expense');
			expect(await state(accountId, '2026-03-31', '590,00')).toMatchObject({
				differenceCents: 700,
				earlierDifferenceCents: 1_000,
				standing: { removable: null }
			});
		});

		it('puts back an adjustment that was deleted, whatever the others stand for', async () => {
			const accountId = await accountWithLaterRow();
			await adjust(accountId, '2026-02-28', '610,00', 1_000);
			const march = await adjust(accountId, '2026-03-31', '600,00', -1_000);
			if (march.status !== 'adjusted') throw new Error(march.status);
			await prisma.transaction.delete({ where: { id: march.transactionId } });

			expect(await state(accountId, '2026-03-31', '600,00')).toMatchObject({
				differenceCents: -1_000,
				adjustable: true
			});
			expect((await adjust(accountId, '2026-03-31', '600,00', -1_000)).status).toBe('adjusted');
		});

		it('offers both when a transaction was deleted: only the member knows if it was a duplicate', async () => {
			const accountId = await accountWithLaterRow();
			await addRow(accountId, '2026-02-15', 1_000, 'income');
			await adjust(accountId, '2026-02-28', '600,00', -1_000);
			await prisma.transaction.deleteMany({
				where: { accountId, date: new Date('2026-02-15T00:00:00.000Z') }
			});
			expect(await state(accountId, '2026-02-28', '600,00')).toMatchObject({
				differenceCents: 1_000,
				adjustable: true,
				standing: { removable: { amountCents: -1_000 } }
			});
		});

		it('leaves the choice between two equal adjustments to the member', async () => {
			const accountId = await accountWithLaterRow();
			const february = await adjust(accountId, '2026-02-28', '590,00', -1_000);
			const march = await adjust(accountId, '2026-03-31', '580,00', -1_000);
			if (february.status !== 'adjusted' || march.status !== 'adjusted') throw new Error();
			await addRow(accountId, '2026-02-20', 1_000, 'expense');
			expect(await state(accountId, '2026-03-31', '580,00')).toMatchObject({
				standing: { ids: [february.transactionId, march.transactionId], removable: null }
			});
		});

		it('sees a transaction the bank dated after the adjustment', async () => {
			const accountId = await accountWithLaterRow();
			const added = await adjust(accountId, '2026-02-28', '590,00', -1_000);
			if (added.status !== 'adjusted') throw new Error(added.status);
			await state(accountId, '2026-03-31', '590,00');
			await addRow(accountId, '2026-03-02', 1_000, 'expense');
			expect(await state(accountId, '2026-03-31', '590,00')).toMatchObject({
				standing: { removable: { id: added.transactionId } }
			});
		});

		it('never blocks the right adjustment behind one of the other direction', async () => {
			const accountId = await accountWithLaterRow();
			await adjust(accountId, '2026-02-28', '608,00', 800);
			const march = await adjust(accountId, '2026-03-31', '598,00', -1_000);
			if (march.status !== 'adjusted') throw new Error(march.status);
			await addRow(accountId, '2026-03-20', 600, 'expense');
			expect(await state(accountId, '2026-03-31', '598,00')).toMatchObject({
				adjustable: true,
				standing: { ids: [march.transactionId], removable: null }
			});

			await prisma.transaction.delete({ where: { id: march.transactionId } });
			expect(await state(accountId, '2026-03-31', '598,00')).toMatchObject({
				differenceCents: -400,
				adjustable: true
			});
			expect((await adjust(accountId, '2026-03-31', '598,00', -400)).status).toBe('adjusted');
		});

		it('looks at no adjustment dated before the starting balance, which no sum counts', async () => {
			const accountId = await accountWithLaterRow();
			await state(accountId, '2026-02-28', '600,00');
			await prisma.transaction.create({
				data: {
					userId,
					accountId,
					categoryId,
					date: new Date('2025-06-30T00:00:00.000Z'),
					label: LABEL,
					amountCents: -1_000n,
					currency: 'EUR',
					exponent: 2,
					type: 'expense',
					source: 'adjustment'
				}
			});
			await addRow(accountId, '2026-02-20', 1_000, 'expense');
			expect(await state(accountId, '2026-02-28', '600,00')).toMatchObject({
				differenceCents: 1_000,
				adjustable: true,
				standing: null
			});
		});
	});

	it('is never proposed as one side of a transfer', async () => {
		const accountId = await accountWithLaterRow();
		const elsewhere = await makeAccount();
		await adjust(accountId, '2026-02-28', '592,27', -773);
		await addRow(elsewhere, '2026-02-28', 773, 'income');
		const amounts = () =>
			loadTransferProposalView(userId, { windowDays: 5 }).then(({ pairs }) =>
				pairs.map((pair) => pair.outId)
			);
		const before = await amounts();
		// The positive: the same movement as a row of the bank is proposed.
		await addRow(accountId, '2026-02-28', 773, 'expense');
		expect(await amounts()).toHaveLength(before.length + 1);
	});
});
