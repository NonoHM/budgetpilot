import { env } from '$env/dynamic/private';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { saveAlertSettings } from '$lib/server/alerts/settings';
import { prisma } from '$lib/server/db';
import { loadTodos } from './todo';

/**
 * The dashboard's to-do list (#1880) on a real engine: whose rows it reads, and which alerts reach
 * it. See vitest.db.config.ts for how to run this.
 */

if (!process.env.DATABASE_URL) {
	throw new Error('This suite writes to a real database. Set DATABASE_URL to a throwaway one.');
}
if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('DATABASE_URL points at dev.db. Point it at a throwaway database instead.');
}

const EUR = { currency: 'EUR', exponent: 2 };
const createdUserIds: string[] = [];
let member: string;
let other: string;

async function makeMember(): Promise<string> {
	const { id } = await prisma.user.create({
		data: {
			email: `todo-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash',
			baseCurrency: 'EUR'
		},
		select: { id: true }
	});
	createdUserIds.push(id);
	return id;
}

const endedAccess = (userId: string, aspspName: string) =>
	prisma.bankConnection.create({
		data: { userId, provider: 'enable-banking', aspspName, status: 'error', consentExpiresAt: null }
	});
const checking = (userId: string, name: string, cents: number) =>
	prisma.netWorthAccount.create({
		data: { userId, name, type: 'checking', balanceCents: BigInt(cents), ...EUR }
	});
const choose = (userId: string, lowBalance: string | null) =>
	saveAlertSettings(userId, {
		consentExpiry: false,
		weeklyDigest: false,
		budgetLimit: false,
		largeCharge: null,
		lowBalance,
		currency: 'EUR'
	});

const linesOf = async (userId: string) =>
	(await loadTodos(userId)).map((todo) =>
		todo.kind === 'consent' ? todo.bank : todo.kind === 'balance' ? todo.account : todo.kind
	);

beforeEach(async () => {
	env.BANK_SYNC_ENABLED = 'true';
	member = await makeMember();
	other = await makeMember();
});

afterAll(async () => {
	delete env.BANK_SYNC_ENABLED;
	await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
});

describe('loadTodos', () => {
	it('is empty for a member with nothing, whatever another member has', async () => {
		await endedAccess(other, 'Their bank');
		await checking(other, 'Theirs', 0);
		await choose(other, '100');
		expect([await linesOf(member), await linesOf(other)]).toEqual([[], ['Their bank', 'Theirs']]);
	});

	it('lists an ended access even with its alert off, and a low balance only once an amount is chosen', async () => {
		await checking(member, 'Main', 5_000);
		await endedAccess(member, 'Bank');
		await choose(member, null);
		const without = await linesOf(member);
		await choose(member, '100');
		expect([without, await linesOf(member)]).toEqual([['Bank'], ['Bank', 'Main']]);
	});
});
