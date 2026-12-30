import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '$lib/server/db';
import { buildBackupExport } from '$lib/server/backup/export';
import { restoreBackup } from '$lib/server/backup/import';
import { backupExportSchema, parseBackupExport } from '$lib/server/backup/schema';
import { parseBirthDate } from '$lib/domain/birthDate';
import { readProfile, saveProfile } from './profile';

/**
 * The name and date of birth of a member (#1905) against a real engine: what is stored, on whose row,
 * and what a backup does with it.
 *
 * See vitest.db.config.ts for how to run this.
 */
if (!process.env.DATABASE_URL) {
	throw new Error('Set DATABASE_URL to a throwaway database: this suite writes to it.');
}
if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('DATABASE_URL points at dev.db, the local development database.');
}

const NOW = new Date('2026-12-30T10:00:00.000Z');
const PAUL = { firstName: ' Paul ', lastName: 'Šťastný 李 😀', birthDate: '1985-03-12' };
const STORED = {
	firstName: 'Paul',
	lastName: 'Šťastný 李 😀',
	birthDate: new Date('1985-03-12T00:00:00.000Z')
};
const NOTHING = { firstName: null, lastName: null, birthDate: null };
const EMPTY = { firstName: '', lastName: '', birthDate: '' };

const ids: string[] = [];
async function member(): Promise<string> {
	const { id } = await prisma.user.create({
		data: { email: `profile-${crypto.randomUUID()}@budgetpilot.invalid`, passwordHash: 'x' },
		select: { id: true }
	});
	ids.push(id);
	return id;
}
const fileOf = async (id: string) =>
	JSON.parse(JSON.stringify(await buildBackupExport(id))) as Record<string, unknown>;

let me: string;
let other: string;
beforeAll(async () => {
	[me, other] = [await member(), await member()];
});
afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: { in: ids } } });
});

describe('the profile of a member', () => {
	it('is empty at first, then stored on that member alone, then cleared', async () => {
		expect(await readProfile(me)).toEqual(NOTHING);
		expect(await saveProfile(me, PAUL, NOW)).toBe('saved');
		expect(await readProfile(me)).toEqual(STORED);
		expect(await readProfile(other)).toEqual(NOTHING);
		// The same form sent twice.
		expect(await saveProfile(me, PAUL, NOW)).toBe('saved');
		expect(await readProfile(me)).toEqual(STORED);
		expect(await saveProfile(me, EMPTY, NOW)).toBe('saved');
		expect(await readProfile(me)).toEqual(NOTHING);
	});

	it.each([
		['firstName', 'x'.repeat(101), 'firstName'],
		['lastName', 'Mercier\u202e', 'lastName'],
		['birthDate', '1985-02-30', 'birthDate'],
		['birthDate', '2026-12-31', 'birthDate']
	])('writes nothing when %s is %j', async (part, value, refused) => {
		await saveProfile(me, PAUL, NOW);
		expect(await saveProfile(me, { ...EMPTY, [part]: value }, NOW)).toBe(refused);
		expect(await readProfile(me)).toEqual(STORED);
	});

	it('holds the longest name on every engine', async () => {
		const longest = '李'.repeat(100);
		expect(await saveProfile(me, { ...EMPTY, firstName: longest }, NOW)).toBe('saved');
		expect((await readProfile(me)).firstName).toBe(longest);
	});
});

describe('the day of birth', () => {
	it('may be today, not tomorrow', () => {
		expect(parseBirthDate('2026-12-30', NOW)).toEqual(new Date('2026-12-30T00:00:00.000Z'));
		expect(parseBirthDate('2026-12-31', NOW)).toBe(false);
	});
});

describe('the profile and the backup', () => {
	it('goes into the file and back to the restoring member only', async () => {
		await saveProfile(me, PAUL, NOW);
		const file = backupExportSchema.parse(await fileOf(me));
		const target = await member();
		await restoreBackup(target, file);
		expect([await readProfile(target), await readProfile(other)]).toEqual([STORED, NOTHING]);
	});

	it('is cleared by a file whose member had given nothing', async () => {
		const target = await member();
		await saveProfile(target, PAUL, NOW);
		await restoreBackup(target, backupExportSchema.parse(await fileOf(other)));
		expect(await readProfile(target)).toEqual(NOTHING);
	});

	it('stays as it is for a file written before it', async () => {
		const { profile: _dropped, ...older } = await fileOf(other);
		await saveProfile(me, PAUL, NOW);
		await restoreBackup(me, backupExportSchema.parse(older));
		expect(await readProfile(me)).toEqual(STORED);
	});

	it.each([
		{ firstName: 'x'.repeat(101) },
		{ firstName: ' Paul' },
		{ lastName: 'Mercier\u202e' },
		{ birthDate: 'soon' },
		{ birthDate: '0026-01-01T00:00:00.000Z' },
		{ birthDate: '2999-01-01T00:00:00.000Z' },
		{ birthDate: '1985-03-12T23:59:00.000Z' },
		{ birthDate: '1985-02-30T00:00:00.000Z' }
	])('refuses a file with %j', async (part) => {
		const file = await fileOf(other);
		const { success } = parseBackupExport({ ...file, profile: { ...NOTHING, ...part } });
		expect(success).toBe(false);
		// The detector: the same file without that part is read.
		expect(parseBackupExport(file).success).toBe(true);
	});
});
