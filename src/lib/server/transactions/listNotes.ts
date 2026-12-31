import { prisma } from '$lib/server/db';
import { anonymizeDetailText, maskGroupedNumbers, truncateText } from './anonymize';

/** The width of the column shows about 25 characters; the details hold the whole note. */
const SHOWN = 80;

/**
 * The start of each note of one page of the list, by transaction id (#1879). Its own read: the
 * search reads every row a member has, and a million notes with them would be held in memory.
 *
 * Most imports keep the bank's label as the note. That one says nothing the row does not, so the
 * column leaves it out.
 */
export async function listNotes(
	userId: string,
	ids: readonly string[]
): Promise<Map<string, string>> {
	const rows = await prisma.transaction.findMany({
		where: { userId, id: { in: [...ids] }, notes: { not: null } },
		select: { id: true, label: true, notes: true, source: true }
	});
	return new Map(
		rows.flatMap(({ id, label, notes, source }) => {
			const note = notes!.trim();
			if (note === '' || note === label.trim()) return [];
			// The bank's words can hold an account number in groups, as in the API (`noteRow`).
			const safe = anonymizeDetailText(source === 'manual' ? note : maskGroupedNumbers(note));
			return [[id, truncateText(safe, SHOWN)] as const];
		})
	);
}
