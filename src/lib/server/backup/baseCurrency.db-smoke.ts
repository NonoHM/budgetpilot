import { afterAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '$lib/server/db';
import { buildBackupExport } from './export';
import { restoreBackup } from './import';
import { backupExportSchema } from './schema';

/**
 * The member's base currency and the backup (#1483), against a real engine: the file carries it,
 * the restore writes it to the restoring member and to no one else, and a file written before the
 * key leaves the base as it was.
 *
 * See vitest.db.config.ts for how to run this.
 */

if (!process.env.DATABASE_URL) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL (and DATABASE_PROVIDER for a ' +
			'server engine) to a throwaway database explicitly. It refuses to fall back to the ' +
			'default local SQLite file.'
	);
}
if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error(
		'DATABASE_URL points at dev.db, the default local development database. Point it at a ' +
			'throwaway database instead.'
	);
}

const createdUserIds: string[] = [];

async function memberWithBase(baseCurrency: string): Promise<string> {
	const user = await prisma.user.create({
		data: {
			email: `base-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash',
			baseCurrency
		},
		select: { id: true }
	});
	createdUserIds.push(user.id);
	return user.id;
}

const baseOf = async (id: string) =>
	(await prisma.user.findUniqueOrThrow({ where: { id }, select: { baseCurrency: true } }))
		.baseCurrency;

afterAll(async () => {
	if (createdUserIds.length > 0) {
		await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
	}
});

describe('the base currency and the backup', () => {
	it('puts the base back on the restoring member only', async () => {
		const source = await memberWithBase('CHF');
		const target = await memberWithBase('EUR');
		const bystander = await memberWithBase('JPY');
		const file = backupExportSchema.parse(
			JSON.parse(JSON.stringify(await buildBackupExport(source)))
		);

		await prisma.user.update({ where: { id: source }, data: { baseCurrency: 'USD' } });
		await restoreBackup(target, file);

		expect([
			file.baseCurrency,
			await baseOf(target),
			await baseOf(source),
			await baseOf(bystander)
		]).toEqual(['CHF', 'CHF', 'USD', 'JPY']);
	});

	it('leaves the base as it was for a file written before the key', async () => {
		const target = await memberWithBase('GBP');
		const { baseCurrency: _dropped, ...older } = await buildBackupExport(target);

		await restoreBackup(target, backupExportSchema.parse(older));

		expect(await baseOf(target)).toBe('GBP');
	});

	// #1738: an instance whose new members count in dollars, and a file from when there were euros only.
	it('goes back to euros for such a file when the base was only the instance’s', async () => {
		vi.stubEnv('BP_DEFAULT_CURRENCY', 'USD');
		const [given, chosen] = [await memberWithBase('USD'), await memberWithBase('CHF')];
		for (const target of [given, chosen]) {
			const { baseCurrency: _dropped, ...older } = await buildBackupExport(target);
			await restoreBackup(target, backupExportSchema.parse(older));
		}
		vi.unstubAllEnvs();
		expect([await baseOf(given), await baseOf(chosen)]).toEqual(['EUR', 'CHF']);
	});
});
