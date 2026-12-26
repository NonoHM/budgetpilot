import { env } from '$env/dynamic/private';
import { beforeAll, describe, expect, it } from 'vitest';
import { applyKindSign, getTransactionKind } from '$lib/domain/transaction';
import { prisma } from '$lib/server/db';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { load as settingsLoad } from '../../../routes/settings/+page.server';
import { readReconciliation, startOver, stateBalance } from './reconciliation';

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
		expect([result.rowCount, result.rows.length]).toEqual([101, 100]);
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

		const data = (await settingsLoad({
			cookies: { get: () => undefined },
			locals: { user: { id: userId, email: 'x@budgetpilot.invalid', role: 'USER' } },
			url: new URL('http://localhost/settings?view=data')
		} as never)) as unknown as { accounts: { id: string; lastStatement: unknown }[] };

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
