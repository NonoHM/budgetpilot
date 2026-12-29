import characters from './fonts/characters.json';

/** Written with the font by `npm run fonts:build`. */
const covered = new Set(
	characters.flatMap(([first, last]) =>
		Array.from({ length: last - first + 1 }, (_, index) => first + index)
	)
);

/**
 * A text the embedded fonts can draw. They hold the Latin letters of Europe: PDF/UA-1 refuses a
 * character without a glyph, and a reader would see an empty box, so a run of others becomes « ? ».
 */
export function printable(text: string): { text: string; whole: boolean } {
	const readable = text
		.normalize('NFC')
		.replace(/[\t\n\r\u2028\u2029]+/g, ' ')
		// Invisible characters, among them those that turn the direction of a line around.
		.replace(/[\p{Cc}\p{Cf}]/gu, '');
	let drawn = '';
	let whole = true;
	let missing = false;
	for (const character of readable) {
		const known = covered.has(character.codePointAt(0)!);
		const space = !known && /\p{Zs}/u.test(character);
		if (known) drawn += character;
		else if (space) drawn += ' ';
		else if (!missing) drawn += '?';
		missing = !known && !space;
		whole &&= !missing;
	}
	return { text: drawn, whole };
}
