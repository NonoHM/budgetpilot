import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { dashboardBlocks, type DashboardLayout } from '$lib/domain/dashboardLayout';
import { buildBackupExport } from '$lib/server/backup/export';
import { restoreBackup } from '$lib/server/backup/import';
import { backupExportSchema } from '$lib/server/backup/schema';
import { prisma } from '$lib/server/db';
import { readMemberDashboardLayout, saveMemberDashboardLayout } from './layout';

/**
 * A member's dashboard layout (#1882) on a real engine: whose row is written, what a row nobody can
 * read gives, and the way through a backup. See vitest.db.config.ts for how to run this.
 */

if (!process.env.DATABASE_URL) {
	throw new Error('This suite writes to a real database. Set DATABASE_URL to a throwaway one.');
}
if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('DATABASE_URL points at dev.db. Point it at a throwaway database instead.');
}

const created: string[] = [];
let member: string;
let other: string;

async function makeMember(): Promise<string> {
	const { id } = await prisma.user.create({
		data: {
			email: `layout-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	});
	created.push(id);
	return id;
}
const columnOf = async (id: string) =>
	(await prisma.user.findUniqueOrThrow({ where: { id }, select: { dashboardLayout: true } }))
		.dashboardLayout;
const fileOf = async (id: string) =>
	backupExportSchema.parse(JSON.parse(JSON.stringify(await buildBackupExport(id))));

const DEFAULT = dashboardBlocks.stored(null);
const chosen: DashboardLayout = {
	grid: [
		{ name: 'forecast', x: 0, w: 12, h: 10 },
		{ name: 'transactions', x: 0, w: 8, h: 18 },
		{ name: 'budgets', x: 8, w: 4, h: 7 },
		{ name: 'goals', x: 8, w: 4, h: 5 }
	],
	order: ['budgets', 'forecast'],
	hidden: ['bills', 'analysis']
};

beforeEach(async () => {
	[member, other] = [await makeMember(), await makeMember()];
});
afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: { in: created } } });
});

describe('a saved layout', () => {
	it('comes back for its member, twice over, and touches nobody else', async () => {
		await saveMemberDashboardLayout(member, chosen);
		await saveMemberDashboardLayout(member, chosen);
		expect([
			await readMemberDashboardLayout(member),
			await readMemberDashboardLayout(other),
			await columnOf(other)
		]).toEqual([chosen, DEFAULT, null]);
	});

	it('is stored as nothing once it is the default one again', async () => {
		await saveMemberDashboardLayout(member, chosen);
		await saveMemberDashboardLayout(member, DEFAULT);
		expect(await columnOf(member)).toBeNull();
	});

	it('gives the default when the stored text cannot be read', async () => {
		await prisma.user.update({ where: { id: member }, data: { dashboardLayout: '{"grid":' } });
		expect(await readMemberDashboardLayout(member)).toEqual(DEFAULT);
	});
});

describe('a layout through a backup', () => {
	it('returns to the member who restores, and to no one else', async () => {
		await saveMemberDashboardLayout(member, chosen);
		const bystander = await makeMember();
		await restoreBackup(other, await fileOf(member));
		expect([
			await readMemberDashboardLayout(other),
			await readMemberDashboardLayout(member),
			await columnOf(bystander)
		]).toEqual([chosen, chosen, null]);
	});

	it('goes back to the default when the file holds none, and stays when the file predates it', async () => {
		const file = await fileOf(member);
		const { dashboardLayout: _absent, ...older } = file;
		await saveMemberDashboardLayout(other, chosen);
		await restoreBackup(other, backupExportSchema.parse(older));
		const kept = await readMemberDashboardLayout(other);
		await restoreBackup(other, file);
		expect([kept, await columnOf(other)]).toEqual([chosen, null]);
	});

	it('drops a block this version does not know', async () => {
		const file = await fileOf(member);
		const weather = { name: 'weather', x: 0, w: 12, h: 4 };
		const later = {
			...chosen,
			grid: [weather, ...chosen.grid!],
			order: ['weather', ...chosen.order!]
		};
		await restoreBackup(other, backupExportSchema.parse({ ...file, dashboardLayout: later }));
		expect(await readMemberDashboardLayout(other)).toEqual(chosen);
	});
});
