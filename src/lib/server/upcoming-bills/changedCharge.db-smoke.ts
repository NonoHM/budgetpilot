import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '$lib/server/db';
import { resolveDatabaseProvider } from '$lib/server/database/provider';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { normalizeStoredRecurringLabel } from '$lib/domain/recurrence';
import { loadChangedRecurringCharge } from '$lib/server/upcoming-bills/service';

/**
 * #1021 candidate 2, ownership on a real engine. The loader reads a member's transactions and
 * stream actions through `userId`; a unit spec's fake decides what those reads return, so only an
 * engine can show that another member's stream never produces this member's line, and another
 * member's exclusion never silences it. Every seeded label carries a per-run token of letters
 * (the display path strips digits), so rows other tests left in the database cannot tie an answer.
 */

if (!process.env.DATABASE_URL) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL (and DATABASE_PROVIDER for a server ' +
			'engine) to a throwaway database explicitly.'
	);
}
if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('DATABASE_URL points at dev.db. Point it at a throwaway database instead.');
}

const provider = resolveDatabaseProvider(process.env);
const createdUserIds: string[] = [];

function letters(length: number): string {
	return Array.from({ length }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join(
		''
	);
}

async function freshUser(): Promise<string> {
	const user = await prisma.user.create({
		data: {
			email: `changed-charge-smoke-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	});
	createdUserIds.push(user.id);
	return user.id;
}

/** Three monthly charges of 13.49 on the 5th, then 15.99 on 2026-11-05. */
async function seedChangedStream(userId: string, label: string): Promise<string[]> {
	const account = await prisma.account.create({
		data: {
			...DEFAULT_DENOMINATION,
			userId,
			name: 'Current account',
			nameKey: computeNameKey('Current account'),
			source: 'csv'
		},
		select: { id: true }
	});
	const category = await prisma.category.create({
		data: { userId, name: 'Subscriptions', nameKey: computeNameKey('Subscriptions') },
		select: { id: true }
	});
	const ids: string[] = [];
	for (const [date, amountCents] of [
		['2026-08-05', -1349],
		['2026-09-05', -1349],
		['2026-10-05', -1349],
		['2026-11-05', -1599]
	] as const) {
		const row = await prisma.transaction.create({
			data: {
				...DEFAULT_DENOMINATION,
				userId,
				accountId: account.id,
				categoryId: category.id,
				date: new Date(`${date}T00:00:00.000Z`),
				label,
				amountCents,
				type: 'expense',
				source: 'csv'
			},
			select: { id: true }
		});
		ids.push(row.id);
	}
	return ids;
}

afterAll(async () => {
	if (createdUserIds.length > 0) {
		await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
	}
	await prisma.$disconnect();
});

describe(`changed recurring charge, ownership (${provider})`, () => {
	let label: string;

	beforeEach(() => {
		// Date only: the loader reads `now` itself, and the database calls need real timers.
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-11-20T12:00:00.000Z'));
		label = `STREAMING ${letters(10).toUpperCase()}`;
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('names the owner’s own changed charge (the positive control)', async () => {
		const owner = await freshUser();
		await seedChangedStream(owner, label);

		const charge = await loadChangedRecurringCharge(owner);
		expect(charge?.label.toUpperCase()).toContain(label.split(' ')[1]);
		expect(charge?.amountCents).toBe(1599);
	});

	it('never names another member’s changed charge', async () => {
		const owner = await freshUser();
		const stranger = await freshUser();
		await seedChangedStream(owner, label);

		expect(await loadChangedRecurringCharge(stranger)).toBeNull();
	});

	it('is not silenced by another member’s exclusion of a stream with the same label', async () => {
		const owner = await freshUser();
		const stranger = await freshUser();
		const ownerIds = await seedChangedStream(owner, label);
		await prisma.recurringStreamAction.create({
			data: {
				userId: stranger,
				kind: 'EXCLUDE',
				direction: 'expense',
				normalizedLabel: normalizeStoredRecurringLabel(label),
				label,
				// The owner's ids too: a reader that dropped `userId` would match on either key.
				anchorTransactionIds: JSON.stringify(ownerIds),
				dueDate: null
			}
		});

		expect((await loadChangedRecurringCharge(owner))?.amountCents).toBe(1599);
	});
});
