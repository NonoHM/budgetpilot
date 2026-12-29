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

/**
 * An account or card number written in groups (« FR76 3000 6000 … », « 4242 4242 … »), or an account
 * number in small letters: `anonymizeDetailText` reads words one at a time and lets each group
 * through. A group after the bank's holds a digit, so the words that follow the number stay. Every
 * count is bounded, so the time stays in line with the text (ASVS v5.0.0-15.2.2).
 */
export function maskGroupedNumbers(value: string): string {
	return value
		.replace(/\s+/g, ' ')
		.replace(
			/\b[a-z]{2}\d{2} ?[a-z0-9]{4}(?: ?(?![a-z]{2}\d{2}\b)(?=[a-z]{0,3}\d)[a-z0-9]{4}){1,7}(?: ?(?=[a-z]{0,2}\d)[a-z0-9]{1,3})?\b/gi,
			(number) => shortened(number, 8)
		)
		.replace(/\b\d{4}(?:[ -]\d{4}){2,4}(?:[ -]?\d{1,3})?\b/g, (number) => shortened(number, 13))
		.replace(/\b3\d{3}[ -]\d{6}[ -]\d{5}\b/g, (number) => shortened(number, 13));
}

const shortened = (number: string, minDigits: number) =>
	number.replace(/\D/g, '').length >= minDigits ? `${number.slice(0, 4).toUpperCase()}…` : number;

/**
 * The name of a statement file, which a bank often makes out of the account number: eight digits or
 * more, together or in groups, are shortened. A date stays, since it is what tells two files apart.
 */
export function maskFileName(name: string): string {
	return name.replace(/\d+(?:[\s._-]+\d+)*/g, (run) => {
		// The odd parts are the days, which `split` keeps because the pattern captures them.
		const parts = run.split(DAY);
		const shown = parts.map((part, i) => (i % 2 === 1 ? part : shortenedRun(part))).join('');
		// Groups that a day stands between, or one that only looks like a day.
		const rest = parts.filter((_, i) => i % 2 === 0).join('');
		return shown === run ? shortenedRun(run, rest) : shown;
	});
}

const DAY =
	/(?<!\d)((?:19|20)\d\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])|(?:19|20)\d\d-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])|(?:19|20)\d\d_(?:0[1-9]|1[0-2])_(?:0[1-9]|[12]\d|3[01])|(?:19|20)\d\d\.(?:0[1-9]|1[0-2])\.(?:0[1-9]|[12]\d|3[01])|(?:0[1-9]|[12]\d|3[01])(?:0[1-9]|1[0-2])(?:19|20)\d\d|(?:0[1-9]|[12]\d|3[01])-(?:0[1-9]|1[0-2])-(?:19|20)\d\d|(?:0[1-9]|[12]\d|3[01])_(?:0[1-9]|1[0-2])_(?:19|20)\d\d|(?:0[1-9]|[12]\d|3[01])\.(?:0[1-9]|1[0-2])\.(?:19|20)\d\d)(?!\d)/;

/** What stands around the number stays, such as the line that parts it from a date. */
const shortenedRun = (run: string, counted = run) =>
	counted.replace(/\D/g, '').length < 8
		? run
		: run.replace(/\d.*\d/s, (number) => `${number.slice(0, 4)}…`);

export function anonymizeReference(value: string): string {
	return value
		.split('|')
		.map((part) => anonymizeDetailText(part))
		.join('|');
}
