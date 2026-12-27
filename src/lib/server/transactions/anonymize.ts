export function truncateText(value: string, maxLength: number): string {
	const normalized = value.trim().replace(/\s+/g, ' ');
	if (normalized.length <= maxLength) return normalized;
	return `${normalized.slice(0, maxLength - 1)}…`;
}

/**
 * Replaces each word that reads as a reference: « REF » and three more characters, or a digit with
 * at least six more after it. Whole words are matched first and tested second, because one pattern
 * for both retries every split of a long word (ASVS v5.0.0-15.2.2).
 */
export function replaceReferences(
	value: string,
	replacement: (reference: string) => string,
	{ anyCase = false } = {}
): string {
	return value.replace(anyCase ? /\b[A-Z0-9]{6,}\b/gi : /\b[A-Z0-9]{6,}\b/g, (word) =>
		/^REF/i.test(word) || /\d/.test(word.slice(0, -6)) ? replacement(word) : word
	);
}

export function anonymizeDetailText(value: string, maxLength = 96): string {
	const normalized = value.trim().replace(/\s+/g, ' ');
	const cardMasked = normalized
		.replace(/\b\d{4,}\s*CB\*+\d+[-\s]*/gi, 'CB****')
		.replace(/\bCB\*+\d+[-\s]*/gi, 'CB****')
		// From the first star of a run only: the others can match nothing the first did not.
		.replace(/(?<!\*)\*{2,}\d{2,}[-\s]*/g, '****');
	const referenceMasked = replaceReferences(cardMasked, (match) => `${match.slice(0, 3)}…`);
	const longDigitMasked = referenceMasked.replace(
		/\b\d{8,}\b/g,
		(match) => `${match.slice(0, 4)}…`
	);
	return truncateText(longDigitMasked, maxLength);
}

export function anonymizeReference(value: string): string {
	return value
		.split('|')
		.map((part) => anonymizeDetailText(part))
		.join('|');
}
