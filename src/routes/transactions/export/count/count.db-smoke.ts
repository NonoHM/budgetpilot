import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '$lib/server/db';
import { requestEvent } from '$lib/testing/requestEvent';
import { GET } from './+server';

/** The count the dialog shows before an export: this member's rows, whatever the address asks. */

async function memberWithRows(name: string, days: string[]) {
	const stamp = `${name}-${Date.now()}`;
	const user = await prisma.user.create({
		data: { email: `${stamp}@example.test`, passwordHash: 'x', role: 'USER' }
	});
	const account = await prisma.account.create({
		data: { userId: user.id, name: stamp, source: 'csv', currency: 'EUR', exponent: 2 }
	});
	const category = await prisma.category.create({
		data: { userId: user.id, name: 'Courses', nameKey: 'courses' }
	});
	for (const day of days) {
		await prisma.transaction.create({
			data: {
				userId: user.id,
				accountId: account.id,
				categoryId: category.id,
				date: new Date(`${day}T00:00:00.000Z`),
				label: `Row ${day}`,
				amountCents: -1250n,
				currency: 'EUR',
				exponent: 2,
				type: 'expense',
				source: 'csv'
			}
		});
	}
	return { user: user.id, account: account.id };
}

let mine: { user: string; account: string };
let theirs: { user: string; account: string };

async function count(search: string): Promise<number> {
	const response = await GET(
		requestEvent({
			locals: { user: { id: mine.user } },
			url: new URL(`http://localhost/transactions/export/count${search}`)
		}) as never
	);
	return (await response.json()).count;
}

beforeAll(async () => {
	mine = await memberWithRows('count-mine', ['2026-06-30', '2026-07-01', '2026-07-31']);
	theirs = await memberWithRows('count-theirs', ['2026-07-01', '2026-07-02']);
});

describe('GET /transactions/export/count', () => {
	it('counts both ends of the period', async () => {
		expect(await count('?from=2026-07-01&to=2026-07-31')).toBe(2);
	});

	it("counts nothing for another member's account, and never their rows", async () => {
		expect([
			await count(''),
			await count(`?account=${mine.account}`),
			await count(`?account=${theirs.account}`)
		]).toEqual([3, 3, 0]);
	});
});
