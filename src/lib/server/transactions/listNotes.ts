import { prisma } from '$lib/server/db';
import { truncateText } from './anonymize';
import { ownNote } from './note';

/** The width of the column shows about 25 characters; the details hold the whole note. */
const SHOWN = 80;

/**
 * The start of the member's note on each row of one page of the list, by transaction id (#1879).
 * Its own read: the search reads every row a member has, and a million notes with them would be
 * held in memory.
 *
 * The bank's text is left to the details (#1939): a filled cell is one the member wrote.
 */
export async function listNotes(
	userId: string,
	ids: readonly string[]
): Promise<Map<string, string>> {
	const rows = await prisma.transaction.findMany({
		where: {
			userId,
			id: { in: [...ids] },
			OR: [{ notes: { not: null } }, { memberNote: { not: null } }]
		},
		select: { id: true, source: true, notes: true, memberNote: true }
	});
	return new Map(
		rows.flatMap((row) => {
			const note = truncateText(ownNote(row) ?? '', SHOWN);
			return note === '' ? [] : [[row.id, note] as const];
		})
	);
}
