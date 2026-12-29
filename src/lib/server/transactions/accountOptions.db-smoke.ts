import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '$lib/server/db';
import { transactionAccounts } from './accountOptions';

/** The accounts a transaction list can be narrowed to: this member's, and only those holding a row. */

async function member(name: string) {
	const stamp = `account-options-${name}-${Date.now()}`;
	const user = await prisma.user.create({
		data: { email: `${stamp}@example.test`, passwordHash: 'x', role: 'USER' }
	});
	const category = await prisma.category.create({
		data: { userId: user.id, name: 'Courses', nameKey: 'courses' }
	});
	const account = async (label: string, rows: number, archivedAt: Date | null = null) => {
		const { id } = await prisma.account.create({
			data: {
				userId: user.id,
				name: label,
				source: 'csv',
				currency: 'EUR',
				exponent: 2,
				archivedAt
			}
		});
		for (let row = 0; row < rows; row += 1) {
			await prisma.transaction.create({
				data: {
					userId: user.id,
					accountId: id,
					categoryId: category.id,
					date: new Date('2026-07-01T00:00:00.000Z'),
					label: `Row ${row}`,
					amountCents: -1250n,
					currency: 'EUR',
					exponent: 2,
					type: 'expense',
					source: 'csv'
				}
			});
		}
		return id;
	};
	return { id: user.id, account };
}

let mine: Awaited<ReturnType<typeof member>>;
let joint: string;
let old: string;

beforeAll(async () => {
	mine = await member('mine');
	old = await mine.account('Livret fermé', 1, new Date('2026-08-01T00:00:00.000Z'));
	joint = await mine.account('Compte joint', 2);
	await mine.account('Sans mouvement', 0);
	const theirs = await member('theirs');
	await theirs.account('Compte de quelqu’un d’autre', 1);
});

describe('transactionAccounts', () => {
	it("lists the member's accounts holding a transaction by name, a closed one included", async () => {
		expect(await transactionAccounts(mine.id)).toEqual([
			{ id: joint, name: 'Compte joint' },
			{ id: old, name: 'Livret fermé' }
		]);
	});
});
