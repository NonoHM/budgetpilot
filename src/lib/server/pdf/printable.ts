/** What stands for a sign a font may lack. A letter without its accent is found by itself. */
const PLAIN: Record<string, string> = {
	'…': '...',
	'·': '-',
	'’': "'",
	'‘': "'",
	'“': '"',
	'”': '"',
	'«': '"',
	'»': '"',
	'–': '-',
	'—': '-',
	'−': '-'
};
/** « … » where the fonts have it: pdfkit writes its own when it cuts a text. */
export const ellipsisIn = (...fonts: readonly ReadonlySet<number>[]) =>
	printable('…', ...fonts).text;

/**
 * A text the embedded fonts can draw. Ours hold the Latin letters of Europe: PDF/UA-1 refuses a
 * character without a glyph, and a reader would see an empty box, so a run of others becomes « ? ».
 * `fonts` are the characters of each one the text is drawn in.
 */
export function printable(
	text: string,
	...fonts: readonly ReadonlySet<number>[]
): { text: string; whole: boolean } {
	const readable = text
		.normalize('NFC')
		.replace(/[\t\n\r\u2028\u2029]+/g, ' ')
		// Invisible characters, among them those that turn the direction of a line around.
		.replace(/[\p{Cc}\p{Cf}]/gu, '');
	const holds = (character: string) =>
		fonts.every((characters) => characters.has(character.codePointAt(0)!));
	let drawn = '';
	let whole = true;
	let missing = false;
	for (const character of readable) {
		const found = holds(character) ? character : standIn(character);
		missing &&= found === null;
		if (found !== null) drawn += found;
		else if (!missing) {
			drawn += '?';
			missing = true;
			whole = false;
		}
	}
	return { text: drawn, whole };

	function standIn(character: string): string | null {
		if (/\p{Zs}/u.test(character)) return ' ';
		const plain = PLAIN[character] ?? character.normalize('NFD')[0];
		return plain !== character && [...plain].every(holds) ? plain : null;
	}
}
