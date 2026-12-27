import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '$lib/server/db';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { buildBackupExport } from './export';
import { restoreBackup } from './import';
import { backupExportSchema } from './schema';

/**
 * #1586: a backup written before the exponent columns names a currency on its accounts and none on
 * its transactions. Migration 20260821120000 gave those rows their ACCOUNT's currency, so the
 * restore must too: EUR inside a USD account is a wrong amount that looks right.
 *
 * See vitest.db.config.ts for how to run this.
 */

if (!process.env.DATABASE_URL) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL (and DATABASE_PROVIDER for a ' +
			'server engine) to a throwaway database explicitly.'
	);
}
if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('DATABASE_URL points at dev.db. Point it at a throwaway database instead.');
}

const createdUserIds: string[] = [];

afterAll(async () => {
	if (createdUserIds.length > 0) {
		await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
	}
});

async function newMember(): Promise<string> {
	const user = await prisma.user.create({
		data: { email: `pre-pair-${crypto.randomUUID()}@example.test`, passwordHash: 'x' }
	});
	createdUserIds.push(user.id);
	return user.id;
}

type Pair = { currency: string; exponent: number };

/** One transaction of `row` inside one account of `account`, for a new member. */
async function memberWithRow(accounts: Array<{ account: Pair; row: Pair }>): Promise<string> {
	const userId = await newMember();
	const category = await prisma.category.create({
		data: { userId, name: 'Courses', nameKey: computeNameKey('Courses') }
	});
	for (const { account, row } of accounts) {
		const name = `Compte ${account.currency}`;
		const created = await prisma.account.create({
			data: { userId, name, nameKey: computeNameKey(name), source: 'csv', ...account }
		});
		await prisma.transaction.create({
			data: {
				userId,
				accountId: created.id,
				categoryId: category.id,
				date: new Date('2026-06-03T00:00:00.000Z'),
				label: `ROW ${account.currency}`,
				amountCents: 1200,
				type: 'expense',
				source: 'csv',
				...row
			}
		});
	}
	return userId;
}

/** The file as a version before the columns wrote it: a currency on accounts, nothing on rows. */
async function preDenominationFile(userId: string) {
	const file = JSON.parse(JSON.stringify(await buildBackupExport(userId)));
	for (const account of file.accounts) delete account.exponent;
	for (const row of file.transactions) {
		delete row.currency;
		delete row.exponent;
	}
	return backupExportSchema.parse(file);
}

async function storedRows(userId: string) {
	const rows = await prisma.transaction.findMany({
		where: { userId },
		orderBy: { label: 'asc' },
		select: {
			currency: true,
			exponent: true,
			account: { select: { currency: true, exponent: true } }
		}
	});
	return rows.map((row) => [
		row.currency,
		row.exponent,
		row.account.currency,
		row.account.exponent
	]);
}

const EUR = { currency: 'EUR', exponent: 2 };
const USD = { currency: 'USD', exponent: 2 };

describe('#1586 transactions with no denomination', () => {
	// Two accounts in one file: separates « its own account's pair » from « one pair for the file ».
	it("take their account's pair, not euros", async () => {
		const file = await preDenominationFile(
			await memberWithRow([
				{ account: EUR, row: EUR },
				{ account: USD, row: USD }
			])
		);
		const target = await newMember();
		await restoreBackup(target, file);

		expect(await storedRows(target)).toEqual([
			['EUR', 2, 'EUR', 2],
			['USD', 2, 'USD', 2]
		]);
	});

	// The migration stamped every row 2 whatever the code, and the account restores at 2 as well.
	it('a yen account of the time restores its rows at the legacy exponent 2', async () => {
		const yen = { currency: 'JPY', exponent: 2 };
		const file = await preDenominationFile(await memberWithRow([{ account: yen, row: yen }]));
		const target = await newMember();
		await restoreBackup(target, file);

		expect(await storedRows(target)).toEqual([['JPY', 2, 'JPY', 2]]);
	});

	// The key names the currency, so a key computed from another pair than the stored one would let
	// the next import of the same statement double the row.
	it('are keyed on the pair they are stored with', async () => {
		const file = await preDenominationFile(await memberWithRow([{ account: USD, row: USD }]));
		file.transactions[0].dedupeKey = 'any key: recomputed, its presence is what counts';
		const target = await newMember();
		await restoreBackup(target, file);

		const stored = await prisma.transaction.findFirstOrThrow({
			where: { userId: target },
			select: { dedupeKey: true }
		});
		expect(stored.dedupeKey).toContain('USD');
		expect(stored.dedupeKey).not.toContain('EUR');
	});

	// The transfer check reads the pair the restore stores: two currencies need no equal amounts,
	// where the euros stamp made both legs EUR and refused the pair.
	it('are compared as a transfer in the pair they are stored with', async () => {
		const file = await preDenominationFile(
			await memberWithRow([
				{ account: EUR, row: EUR },
				{ account: USD, row: USD }
			])
		);
		const [out, back] = file.transactions;
		Object.assign(out, { type: 'expense', amountCents: 1000, transferPairId: back.id });
		Object.assign(back, { type: 'income', amountCents: 1083, transferPairId: out.id });
		const target = await newMember();
		await restoreBackup(target, file);

		expect(
			await prisma.transaction.count({ where: { userId: target, transferPairId: { not: null } } })
		).toBe(2);
	});
});

describe('#1586 a transaction that names another pair than its account', () => {
	// RESTORED AS WRITTEN, deliberately not refused. Restores before this fix, and the account folding
	// before #1090, stored such rows in real databases, and the export copies them verbatim: refusing
	// the file would refuse a member's own backup, which is the case #1479 ruled on.
	it("restores a member's own export unchanged", async () => {
		const file = backupExportSchema.parse(
			JSON.parse(
				JSON.stringify(await buildBackupExport(await memberWithRow([{ account: USD, row: EUR }])))
			)
		);
		const target = await newMember();
		await restoreBackup(target, file);

		expect(await storedRows(target)).toEqual([['EUR', 2, 'USD', 2]]);
	});
});
