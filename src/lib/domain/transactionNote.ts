/** What a member writes on a transaction. Every way in reads the bound here. */
export const MAX_NOTE_LENGTH = 500;

/**
 * A note as it is stored: the lines stay, with the line break the field shows, so a note read back
 * compares equal to what is typed. Goes without the control characters, which PostgreSQL refuses in
 * part. A note made of nothing visible is none.
 */
export function normalizeNote(raw: string | null | undefined): string {
	const note = (raw ?? '')
		.toWellFormed()
		.replace(/\r\n?/g, '\n')
		.replace(/[^\P{Cc}\t\n]/gu, '')
		.trim();
	return /^[\s\p{Cf}]*$/u.test(note) ? '' : note;
}
