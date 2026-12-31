import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { prisma } from '$lib/server/db';
import { listNotes } from './listNotes';

/** The notes of a page of /transactions, on a real engine: whose they are, and how much is sent. */
if (!process.env.DATABASE_URL || /(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('Set DATABASE_URL to a throwaway database: this suite writes to it.');
}

async function member(notes: (string | null)[], source = 'manual', memberNote?: string) {
	const { id: userId } = await prisma.user.create({
		data: { email: `notes-${crypto.randomUUID()}@budgetpilot.invalid`, passwordHash: 'none' },
		select: { id: true }
	});
	const account = await prisma.account.create({
		data: { ...DEFAULT_DENOMINATION, userId, name: 'Notes' },
		select: { id: true }
	});
	const category = await prisma.category.create({
		data: { userId, name: 'Food', nameKey: computeNameKey('Food') },
		select: { id: true }
	});
	const ids: string[] = [];
	for (const text of notes) {
		const row = await prisma.transaction.create({
			data: {
				...DEFAULT_DENOMINATION,
				userId,
				accountId: account.id,
				categoryId: category.id,
				date: new Date('2026-03-01T00:00:00.000Z'),
				label: 'row',
				notes: text,
				memberNote,
				amountCents: -100,
				type: 'expense',
				source
			},
			select: { id: true }
		});
		ids.push(row.id);
	}
	return { userId, ids };
}

describe('listNotes', () => {
	let mine: Awaited<ReturnType<typeof member>>;
	let theirs: Awaited<ReturnType<typeof member>>;

	beforeAll(async () => {
		mine = await member(['With Marc', null, 'long '.repeat(100), 'not on this page']);
		theirs = await member(['private']);
	});

	it("gives the notes of the rows asked for, and never another member's", async () => {
		const asked = [...mine.ids.slice(0, 3), ...theirs.ids];
		const notes = await listNotes(mine.userId, asked);
		expect([...notes.keys()].sort()).toEqual([mine.ids[0], mine.ids[2]].sort());
		expect(notes.get(mine.ids[0])).toBe('With Marc');
	});

	it('sends the start of a long one', async () => {
		const note = (await listNotes(mine.userId, mine.ids)).get(mine.ids[2])!;
		expect(note.startsWith('long long')).toBe(true);
		expect(note.length).toBeLessThanOrEqual(80);
	});

	it('leaves the text of the bank to the details, and shows the note written beside it', async () => {
		const bank = ['Card 4242 4242 4242 4242 shop', null];
		const plain = await member(bank, 'csv');
		expect((await listNotes(plain.userId, plain.ids)).size).toBe(0);
		const noted = await member(bank, 'csv', 'To\nshare');
		expect([...(await listNotes(noted.userId, noted.ids)).values()]).toEqual([
			'To share',
			'To share'
		]);
	});

	it('answers an empty page', async () => {
		expect((await listNotes(mine.userId, [])).size).toBe(0);
	});
});
