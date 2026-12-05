import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '$lib/server/db';
import { resolveDatabaseProvider } from '$lib/server/database/provider';

/**
 * After the 1.5 migration drops `User.aiInsightsEnabled` and `User.aiIncludeLabels` (#1195), the
 * app's client still creates a user and reads the whole row back (no `select`) on each engine. A
 * client still declaring either field writes its default on `create` and selects it on the read,
 * and fails here with P2022, as the 1.3 client does. Column absence itself is CI's
 * `migrate diff --exit-code`.
 */

if (!process.env.DATABASE_URL || /(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('Set DATABASE_URL to a throwaway database: this suite writes users.');
}

const provider = resolveDatabaseProvider(process.env);

const createdUserIds: string[] = [];

afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
	await prisma.$disconnect();
});

describe(`the dropped AI preference columns (${provider})`, () => {
	it('the client creates a user and reads the whole row back', async () => {
		const created = await prisma.user.create({
			data: {
				email: `db-smoke-${crypto.randomUUID()}@budgetpilot.invalid`,
				passwordHash: 'db-smoke-not-a-real-hash'
			}
		});
		createdUserIds.push(created.id);
		const read = await prisma.user.findFirst({ where: { id: created.id } });
		expect(read?.email).toBe(created.email);
	});
});
