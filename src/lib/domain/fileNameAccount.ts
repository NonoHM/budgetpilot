import { normalizeForMatch } from './normalize';

/**
 * #1208: which of the member's accounts a statement's file NAME names.
 *
 * An account matches when its folded words appear contiguously among the stem's folded words, so
 * "releve_livret-a_2026.csv" names "Livret A" and "livretage-a.csv" does not. Folding is
 * `normalizeForMatch`, the one used for matching names elsewhere. The extension is dropped: a name
 * equal to "csv" is not evidence. A name folding to fewer than three letters or digits never
 * matches, because "A" would match any file with that word in it.
 *
 * Every match is returned, in the order given: two matches are a question, never a choice made here.
 */
export function accountsNamedByFileName(
	fileName: string | undefined,
	accounts: readonly { id: string; name: string }[]
): string[] {
	// Bounded: a file name longer than any file system allows carries no more evidence.
	const stem = words((fileName ?? '').slice(0, 255).replace(/\.[^.]*$/, ''));
	const joined = ` ${stem.join(' ')} `;
	return accounts
		.filter((account) => {
			const name = words(account.name);
			return name.join('').length >= 3 && joined.includes(` ${name.join(' ')} `);
		})
		.map((account) => account.id);
}

function words(text: string): string[] {
	return normalizeForMatch(text)
		.split(/[^\p{L}\p{N}]+/u)
		.filter((word) => word !== '');
}
