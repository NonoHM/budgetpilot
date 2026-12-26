import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { env } from '$env/dynamic/private';
import { prisma } from '$lib/server/db';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { accountsForPicker } from '$lib/server/accounts/projection';
import { runStatementAccountBackfill } from '$lib/server/import/accountBackfill';
import { buildBackupExport } from './export';
import { restoreBackup } from './import';
import { backupExportSchema } from './schema';

/**
 * An account's archived state and institution through a backup and back, against a real engine
 * (#1176, #1102).
 *
 * Both columns change what the application DOES with the account after a restore, which is what
 * these tests assert: `archivedAt` decides whether the account is offered as an import
 * destination, and a null `institution` on a bank's bucket puts it back in the boot backfill,
 * which renames it to the bank's name. Asserting the columns alone would miss the second.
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

async function freshUser(): Promise<string> {
	const user = await prisma.user.create({
		data: {
			email: `account-round-trip-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	});
	createdUserIds.push(user.id);
	return user.id;
}

async function account(
	userId: string,
	fields: { name: string; source: string; institution?: string | null; archivedAt?: Date | null }
) {
	return prisma.account.create({
		data: {
			userId,
			currency: 'EUR',
			exponent: 2,
			nameKey: computeNameKey(fields.name),
			...fields
		},
		select: { id: true }
	});
}

type BackupFile = { accounts: Record<string, unknown>[] } & Record<string, unknown>;

/** The user's data as the downloaded file, before any upload. */
async function exportedFile(userId: string): Promise<BackupFile> {
	return JSON.parse(JSON.stringify(await buildBackupExport(userId)));
}

async function restore(userId: string, file: BackupFile): Promise<void> {
	await restoreBackup(userId, backupExportSchema.parse(file));
}

async function restoredAccounts(userId: string) {
	return prisma.account.findMany({
		where: { userId },
		select: { name: true, source: true, institution: true, archivedAt: true }
	});
}

beforeAll(() => {
	env.RATE_LIMIT_HASH_SECRET ??= 'c7'.repeat(32);
});

afterAll(async () => {
	if (createdUserIds.length > 0) {
		await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
	}
});

const STATEMENT = {
	openingDate: new Date('2026-01-05T00:00:00.000Z'),
	openingBalanceCents: -12_345,
	statementDate: new Date('2026-03-31T00:00:00.000Z'),
	statementBalanceCents: 80_000
};

/** Field by field: an extended-client row carries a symbol key `toEqual` reads (#1478). */
async function restoredStatement(userId: string) {
	const row = await prisma.account.findFirstOrThrow({
		where: { userId },
		select: {
			openingDate: true,
			openingBalanceCents: true,
			statementDate: true,
			statementBalanceCents: true,
			syncedBalanceDate: true,
			syncedBalanceCents: true
		}
	});
	return {
		openingDate: row.openingDate,
		openingBalanceCents: row.openingBalanceCents,
		statementDate: row.statementDate,
		statementBalanceCents: row.statementBalanceCents,
		synced: [row.syncedBalanceDate, row.syncedBalanceCents]
	};
}

describe('an account through a backup', () => {
	it('comes back with its starting balance and last statement, without the bank balance (#187)', async () => {
		// SEPARATES « the four columns are carried » FROM « they restore as null », where the next
		// statement would silently record a new starting balance and absorb any missing row.
		const userId = await freshUser();
		await account(userId, { name: 'Joint', source: 'csv' });
		await prisma.account.updateMany({
			where: { userId },
			data: {
				...STATEMENT,
				syncedBalanceDate: new Date('2026-04-02T00:00:00.000Z'),
				syncedBalanceCents: 81_000
			}
		});

		await restore(userId, await exportedFile(userId));

		expect(await restoredStatement(userId)).toEqual({ ...STATEMENT, synced: [null, null] });
	});

	it('restores a file written before statements existed as an account with none', async () => {
		const userId = await freshUser();
		await account(userId, { name: 'Joint', source: 'csv' });
		await prisma.account.updateMany({ where: { userId }, data: STATEMENT });
		const file = await exportedFile(userId);
		for (const row of file.accounts) for (const key of Object.keys(STATEMENT)) delete row[key];

		await restore(userId, file);

		expect(await restoredStatement(userId)).toEqual({
			openingDate: null,
			openingBalanceCents: null,
			statementDate: null,
			statementBalanceCents: null,
			synced: [null, null]
		});
	});

	it.each([
		['one of the four missing', { openingBalanceCents: null }],
		['a statement dated at noon', { statementDate: '2026-03-31T12:00:00.000Z' }],
		['a statement in the future', { statementDate: '2999-01-01T00:00:00.000Z' }],
		['a start after its statement', { openingDate: '2026-04-02T00:00:00.000Z' }]
	])('refuses a file with %s', async (_, edit) => {
		const userId = await freshUser();
		await account(userId, { name: 'Joint', source: 'csv' });
		await prisma.account.updateMany({ where: { userId }, data: STATEMENT });
		const file = await exportedFile(userId);
		expect(backupExportSchema.safeParse(file).success, 'calibration: unedited, it parses').toBe(
			true
		);
		Object.assign(file.accounts[0], edit);

		const parsed = backupExportSchema.safeParse(file);

		expect(parsed.error?.issues.map((issue) => issue.path.join('.'))).toEqual([
			'accounts.0.statementDate'
		]);
	});

	it('comes back archived, at the same instant, and out of the import picker', async () => {
		// SEPARATES « archivedAt is carried » FROM « the restore writes the column default », which
		// is null and puts the account back among the import destinations it had left.
		const userId = await freshUser();
		const archivedAt = new Date(Date.UTC(2026, 3, 7, 9, 30, 15, 250));
		await account(userId, { name: 'Ancien compte', source: 'csv' });
		expect(
			accountsForPicker(await restoredAccounts(userId)),
			'calibration: an unarchived csv account is a destination'
		).toHaveLength(1);
		await prisma.account.updateMany({ where: { userId }, data: { archivedAt } });

		await restore(userId, await exportedFile(userId));

		const [restored] = await restoredAccounts(userId);
		expect(restored.archivedAt?.toISOString()).toBe(archivedAt.toISOString());
		expect(accountsForPicker([restored])).toHaveLength(0);
	});

	it('keeps the name a member gave a bank account through a restore and the next backfill', async () => {
		// SEPARATES « institution is carried » FROM « restored as null », where the boot backfill
		// selects the bucket again and renames it to the bank's name, since that name is free.
		const userId = await freshUser();
		await account(userId, { name: 'Joint Revolut', source: 'revolut', institution: 'Revolut' });

		await restore(userId, await exportedFile(userId));
		await runStatementAccountBackfill({ prisma });

		const [restored] = await restoredAccounts(userId);
		expect({ name: restored.name, institution: restored.institution }).toEqual({
			name: 'Joint Revolut',
			institution: 'Revolut'
		});
	});

	it('keeps a renamed bank account named when restoring a file written before this change', async () => {
		// Every backup downloaded from 1.3.0 or earlier carries neither key, so the institution
		// cannot come from the file. SEPARATES « the restore derives it from the source » FROM
		// « it writes null », where the backfill renames « Joint BP » to the bank's name.
		const userId = await freshUser();
		await account(userId, {
			name: 'Joint BP',
			source: 'banque_populaire',
			institution: 'Banque Populaire',
			archivedAt: new Date(Date.UTC(2026, 0, 2))
		});
		const file = await exportedFile(userId);
		for (const row of file.accounts) {
			delete row.archivedAt;
			delete row.institution;
		}

		await restore(userId, file);
		await runStatementAccountBackfill({ prisma });

		const [restored] = await restoredAccounts(userId);
		expect(restored).toEqual({
			name: 'Joint BP',
			source: 'banque_populaire',
			institution: 'Banque Populaire',
			archivedAt: null
		});
	});

	it('leaves a bank account still under the machine name for the backfill to name', async () => {
		// A file exported before 2026-08-22 can hold a bank's bucket under « Compte import CSV ».
		// SEPARATES « the restore derives the institution only for a name the member chose » FROM
		// « for every bank account », where the bucket is never renamed and the screen shows the
		// storage key raw, with no invitation to rename it. Found by pass A on #1176.
		const userId = await freshUser();
		await account(userId, { name: 'Compte import CSV', source: 'revolut', institution: null });
		const file = await exportedFile(userId);
		for (const row of file.accounts) {
			delete row.archivedAt;
			delete row.institution;
		}

		await restore(userId, file);
		await runStatementAccountBackfill({ prisma });

		const [restored] = await restoredAccounts(userId);
		expect({ name: restored.name, institution: restored.institution }).toEqual({
			name: 'Revolut',
			institution: 'Revolut'
		});
	});

	it('gives an account whose source names no bank no institution', async () => {
		// The other half of the derivation: a recompute that wrote a bank for every account would
		// pass the test above and stop inviting a generic bucket to be renamed.
		const userId = await freshUser();
		await account(userId, { name: 'Compte manuel', source: 'csv' });

		await restore(userId, await exportedFile(userId));

		const [restored] = await restoredAccounts(userId);
		expect(restored.institution).toBeNull();
	});
});
