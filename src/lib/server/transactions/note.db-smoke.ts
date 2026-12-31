import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '$lib/server/db';
import { buildBackupExport } from '$lib/server/backup/export';
import { restoreBackup } from '$lib/server/backup/import';
import { parseBackupExport } from '$lib/server/backup/schema';
import { readNotes } from '$lib/server/api/readers';
import { createManualTransaction } from '$lib/server/budget/dashboard';
import { noteTexts, saveNote } from './note';

const BANK_TEXT = 'VIR SEPA FR76 3000 6000 0112 3456 7890 189 LOYER';
const NOTE = 'Rent of July,\npaid late';

let userId: string;
let otherId: string;
let imported: string;
let typed: string;

beforeEach(async () => {
	const member = () =>
		prisma.user.create({
			data: { email: `note-${crypto.randomUUID()}@example.test`, passwordHash: 'x' }
		});
	userId = (await member()).id;
	otherId = (await member()).id;
	const account = await prisma.account.create({
		data: { userId, name: 'Note account', source: 'Bank', currency: 'EUR', exponent: 2 }
	});
	const category = await prisma.category.create({
		data: { userId, name: 'Housing', nameKey: 'housing' }
	});
	const row = (source: string, notes: string | null) =>
		prisma.transaction.create({
			data: {
				userId,
				accountId: account.id,
				categoryId: category.id,
				date: new Date('2026-07-02'),
				label: 'LOYER',
				amountCents: 70000,
				currency: 'EUR',
				exponent: 2,
				type: 'expense',
				source,
				notes
			}
		});
	imported = (await row('Bank', BANK_TEXT)).id;
	typed = (await row('manual', null)).id;
});

afterEach(async () => {
	await prisma.transaction.deleteMany({ where: { userId: { in: [userId, otherId] } } });
	await prisma.user.deleteMany({ where: { id: { in: [userId, otherId] } } });
});

const stored = (id: string) =>
	prisma.transaction.findUniqueOrThrow({
		where: { id },
		select: { label: true, source: true, notes: true, memberNote: true }
	});

describe('saveNote', () => {
	it('writes beside the text of the bank, never over it', async () => {
		expect(await saveNote(userId, imported, NOTE)).toBe(true);
		const row = await stored(imported);
		expect(row.notes).toBe(BANK_TEXT);
		expect(noteTexts(row)).toEqual({ own: NOTE, bank: 'VIR SEPA FR76… LOYER' });
	});

	it('writes the one note that a transaction typed by hand has', async () => {
		await saveNote(userId, typed, NOTE);
		const row = await stored(typed);
		expect([row.notes, row.memberNote]).toEqual([NOTE, null]);
		expect(noteTexts(row)).toEqual({ own: NOTE, bank: null });
	});

	it('stores the same thing when sent twice, and clears with an empty text', async () => {
		await saveNote(userId, imported, NOTE);
		await saveNote(userId, imported, NOTE);
		expect((await stored(imported)).memberNote).toBe(NOTE);
		await saveNote(userId, imported, '');
		expect(await stored(imported)).toMatchObject({ notes: BANK_TEXT, memberNote: null });
	});

	it("does not reach another member's transaction", async () => {
		expect(await saveNote(otherId, imported, 'mine now')).toBe(false);
		expect(await saveNote(otherId, typed, 'mine now')).toBe(false);
		expect((await stored(imported)).memberNote).toBeNull();
		expect((await stored(typed)).notes).toBeNull();
	});

	it('holds the longest note, in letters of four bytes', async () => {
		const long = '😀'.repeat(250);
		await saveNote(userId, imported, long);
		expect((await stored(imported)).memberNote).toBe(long);
	});
});

it('comes back from a backup, beside the text of the bank', async () => {
	await saveNote(userId, imported, NOTE);
	const file = JSON.parse(JSON.stringify(await buildBackupExport(userId)));
	await restoreBackup(userId, parseBackupExport(file).data!);
	const rows = await prisma.transaction.findMany({
		where: { userId, source: 'Bank' },
		select: { notes: true, memberNote: true }
	});
	expect(rows.map(({ notes, memberNote }) => ({ notes, memberNote }))).toEqual([
		{ notes: BANK_TEXT, memberNote: NOTE }
	]);
});

it('is read by the API under a name of its own, also where the bank wrote nothing', async () => {
	await prisma.transaction.update({ where: { id: imported }, data: { notes: null } });
	await saveNote(userId, imported, NOTE);
	await saveNote(userId, typed, 'Cash');
	const { data } = await readNotes({ userId } as Parameters<typeof readNotes>[0], { limit: 10 });
	expect(
		new Map(data.map(({ transactionId, note, ownNote }) => [transactionId, [note, ownNote]]))
	).toEqual(
		new Map([
			[imported, [null, NOTE]],
			[typed, ['Cash', 'Cash']]
		])
	);
});

describe('a transaction typed by hand', () => {
	const add = async (note: string) => {
		await createManualTransaction(userId, {
			date: '2026-07-03',
			label: 'Market',
			amount: '-12',
			category: 'Housing',
			note
		});
		return prisma.transaction.findFirstOrThrow({
			where: { userId, label: 'Market' },
			select: { notes: true, memberNote: true }
		});
	};

	it('takes its note at once, or none', async () => {
		expect(await add('  cash\r\nat the stall ')).toMatchObject({
			notes: 'cash\nat the stall',
			memberNote: null
		});
	});

	it('is not stored at all with a note too long', async () => {
		await expect(add('x'.repeat(501))).rejects.toMatchObject({ status: 400 });
		expect(await prisma.transaction.count({ where: { userId, label: 'Market' } })).toBe(0);
	});
});
