/**
 * Characters nobody sees: joiners, direction overrides, tag letters, blank letters, and the selectors
 * that do not show. A label can carry a whole sentence in them for a model to read and its member to
 * miss (`AISVS 1.0 C10.4.2`). U+FE0F stays on an emoji, as it only colors it.
 */
const INVISIBLE =
	/(?!\uFE0F)[\p{Cf}\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}\u2800]|(?<!\p{Extended_Pictographic})\uFE0F(?!\u20E3)/gu;

/**
 * JSON with those characters written out as escapes: seen by whoever reads, and lost by nobody, since
 * a name goes back to the API as it was read.
 */
export const visibleJson = (value: unknown): string =>
	JSON.stringify(value).replace(INVISIBLE, (character) =>
		character
			.split('')
			.map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`)
			.join('')
	);
