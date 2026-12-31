import { prisma } from '$lib/server/db';
import { anonymizeDetailText, maskGroupedNumbers } from './anonymize';

/**
 * The two texts beside a transaction, and which column holds each.
 *
 * `notes` is what came with the row: the bank's text, or the member's own on a transaction typed by
 * hand or added by the API. `memberNote` is what a member wrote on a row that a bank or a file
 * brought, so that neither text ever replaces the other. `source` never changes once a row exists.
 */
export interface NoteColumns {
	source: string;
	label: string;
	notes: string | null;
	memberNote: string | null;
}

/** Typed by hand or added by the API: `notes` is then the member's. */
export const isOwnRow = (source: string) => source === 'manual';

/** The member's words, as they wrote them. */
export const ownNote = ({
	source,
	notes,
	memberNote
}: Pick<NoteColumns, 'source' | 'notes' | 'memberNote'>): string | null =>
	(isOwnRow(source) ? notes : memberNote) || null;

/**
 * Both texts, for a screen or a file. The bank's can hold an account or a card number, so it is
 * masked, and left out where the import only repeated the label there.
 */
export function noteTexts(row: NoteColumns): { own: string | null; bank: string | null } {
	const bank = isOwnRow(row.source) ? '' : (row.notes ?? '').trim();
	return {
		own: ownNote(row),
		bank:
			bank === '' || bank === row.label.trim()
				? null
				: anonymizeDetailText(maskGroupedNumbers(bank), Infinity)
	};
}

/** False when the member has no such transaction. An empty note clears it. */
export async function saveNote(userId: string, id: string, note: string): Promise<boolean> {
	const row = await prisma.transaction.findFirst({
		where: { id, userId },
		select: { source: true }
	});
	if (!row) return false;
	const text = note || null;
	const own = isOwnRow(row.source);
	const { count } = await prisma.transaction.updateMany({
		where: { id, userId },
		data: { notes: own ? text : undefined, memberNote: own ? undefined : text }
	});
	return count > 0;
}
