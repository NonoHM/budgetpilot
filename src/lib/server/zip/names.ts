/** What Windows, or a shell, reads as something other than a letter of a name. */
const NOT_IN_A_NAME = /[\p{C}\\/:*?"<>|]+/gu;
/** The names Windows keeps for itself, whatever follows a dot. */
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;
const MAX_LENGTH = 60;
/** Cut before anything else reads the name: normalising is not linear. */
const MAX_READ = 500;

/** Two names a disk that ignores case and accents takes for one. */
const folded = (name: string) => name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * File names out of names a member typed, for the inside of an archive (ASVS v5.0.0-5.4.2): no
 * folder, nothing a system refuses, and no two alike, also where case and accents make no difference.
 * `fallback` begins a name with nothing left, or one a system keeps for itself.
 */
export function archiveNames(
	files: readonly { name: string; extension: string }[],
	fallback: string
): string[] {
	const taken = new Set<string>();
	const copies = new Map<string, number>();
	return files.map(({ name, extension }) => {
		const cut = Array.from(name.slice(0, MAX_READ).normalize('NFC').replace(NOT_IN_A_NAME, '-'))
			.slice(0, MAX_LENGTH)
			.join('')
			.replace(/^[\s.]+|[\s.]+$/g, '');
		const base = !cut || RESERVED.test(cut) ? `${fallback}${cut && `-${cut}`}` : cut;
		// From the last number given, or thousands of names alike would each try them all.
		const alike = folded(base);
		for (let copy = (copies.get(alike) ?? 0) + 1; ; copy++) {
			const candidate = copy === 1 ? base : `${base} (${copy})`;
			const key = folded(candidate);
			if (taken.has(key)) continue;
			taken.add(key);
			copies.set(alike, copy);
			return `${candidate}.${extension}`;
		}
	});
}
