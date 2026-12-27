import { beforeEach, describe, expect, it } from 'vitest';
import { GENERIC_BUCKET_STORED_NAME } from '$lib/domain/account';
import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import * as m from '$lib/paraglide/messages';
import { prisma } from '$lib/server/db';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { readNetWorthAccounts } from './service';

/**
 * Which imported accounts a net worth account can check a statement for (#1672).
 *
 * On a real engine because the owner clause sits in a nested select: a unit spec's fake would
 * answer whatever it was given, so removing the clause would leave it green.
 */
if (!process.env.DATABASE_URL || /(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('Set DATABASE_URL to a throwaway database: this suite writes to it.');
}

const member = async () =>
	(
		await prisma.user.create({
			data: {
				email: `nw-statement-${crypto.randomUUID()}@budgetpilot.invalid`,
				passwordHash: 'db-smoke-not-a-real-hash'
			},
			select: { id: true }
		})
	).id;

let userId: string;
let netWorthAccountId: string;

beforeEach(async () => {
	userId = await member();
	netWorthAccountId = (
		await prisma.netWorthAccount.create({
			data: {
				...DEFAULT_DENOMINATION,
				userId,
				name: 'Joint',
				type: 'checking',
				balanceCents: 120_000n
			},
			select: { id: true }
		})
	).id;
});

async function linked(
	name: string,
	source: string,
	{ owner = userId, createdAt = new Date() } = {}
): Promise<string> {
	const account = await prisma.account.create({
		data: {
			...DEFAULT_DENOMINATION,
			userId: owner,
			name,
			nameKey: computeNameKey(name),
			source,
			createdAt,
			netWorthAccountId
		},
		select: { id: true }
	});
	return account.id;
}

const read = async () =>
	(await readNetWorthAccounts(userId)).find((account) => account.id === netWorthAccountId);

describe('statementAccounts', () => {
	it('is empty for an account no import is linked to', async () => {
		expect(await read()).toMatchObject({ connected: false, statementAccounts: [] });
	});

	it('names every imported account linked to it, oldest first', async () => {
		// Inserted newest first, so the order read is the date's and not the insertion's.
		const second = await linked('Bank B', 'mock_connector', { createdAt: new Date('2026-02-01') });
		const first = await linked('Bank A', 'csv', { createdAt: new Date('2026-01-01') });
		expect((await read())?.statementAccounts).toEqual([
			{ id: first, displayName: 'Bank A' },
			{ id: second, displayName: 'Bank B' }
		]);
	});

	// Separates the shown name from the stored one, which is French and the machine's.
	it('shows the generic bucket under its display name', async () => {
		await linked(GENERIC_BUCKET_STORED_NAME, 'csv');
		const [shown] = (await read())?.statementAccounts ?? [];
		expect(shown.displayName).toBe(m.accounts_generic_bucket());
	});

	// Separates « linked » from « has statements »: the manual bucket is connected and has none.
	it('leaves out the manual bucket, which stays connected', async () => {
		await linked('Compte manuel', 'manual');
		expect(await read()).toMatchObject({ connected: true, statementAccounts: [] });
	});

	it('never names an account of another member', async () => {
		await linked('Not yours', 'csv', { owner: await member() });
		expect(await read()).toMatchObject({ connected: false, statementAccounts: [] });
	});
});
