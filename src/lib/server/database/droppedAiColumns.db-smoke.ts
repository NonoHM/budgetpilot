import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '$lib/server/db';
import { resolveDatabaseProvider } from '$lib/server/database/provider';

/**
 * The 1.5 migration drops `User.aiInsightsEnabled` and `User.aiIncludeLabels` (#1195), on the
 * migrated database itself, on each engine.
 *
 * Two properties, each separating two states:
 * - the `User` table, read from the engine's own catalogue, has neither column and still has
 *   `passwordHash`: « dropped » from « still there » and from « read the wrong table »;
 * - the app's client creates a user and reads it back whole (no `select`): a client still
 *   declaring either field would write its default on `create` and select it on the read, and fail
 *   with P2022 here, which is what the 1.3 client does on this database.
 */

if (!process.env.DATABASE_URL || /(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('Set DATABASE_URL to a throwaway database: this suite writes users.');
}

const provider = resolveDatabaseProvider(process.env);

const CATALOGUE: Record<typeof provider, string> = {
	sqlite: `SELECT name FROM pragma_table_info('User')`,
	postgresql:
		`SELECT column_name AS name FROM information_schema.columns ` +
		`WHERE table_schema = current_schema() AND table_name = 'User'`,
	mysql:
		`SELECT column_name AS name FROM information_schema.columns ` +
		`WHERE table_schema = DATABASE() AND table_name = 'User'`
};

const createdUserIds: string[] = [];

afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
	await prisma.$disconnect();
});

describe(`the dropped AI preference columns (${provider})`, () => {
	it('the User table has neither column after the migrations', async () => {
		const rows = (await prisma.$queryRawUnsafe(CATALOGUE[provider])) as Array<{ name: string }>;
		const columns = rows.map((row) => String(row.name));
		expect(columns, 'the catalogue read the User table').toContain('passwordHash');
		expect(columns.filter((name) => /^ai(InsightsEnabled|IncludeLabels)$/.test(name))).toEqual([]);
	});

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
