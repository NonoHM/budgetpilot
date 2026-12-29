/** What Windows, or a shell, reads as something other than a letter of a name. */
const NOT_IN_A_NAME = /[\p{C}\\/:*?"<>|]+/gu;
/** The names Windows keeps for itself, whatever follows a dot. */
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;
const MAX_LENGTH = 60;

/**
 * File names out of names a member typed, for the inside of an archive (ASVS v5.0.0-5.4.2): no
 * folder, nothing a system refuses, and no two alike, also where case and accents make no difference.
 */
export function archiveNames(names: readonly string[], extension: string): string[] {
	const taken = new Set<string>();
	return names.map((name) => {
		const cut = Array.from(name.normalize('NFC').replace(NOT_IN_A_NAME, '-'))
			.slice(0, MAX_LENGTH)
			.join('')
			.replace(/^[\s.]+|[\s.]+$/g, '');
		const base = !cut || RESERVED.test(cut) ? `account${cut && `-${cut}`}` : cut;
		for (let copy = 1; ; copy++) {
			const candidate = copy === 1 ? base : `${base} (${copy})`;
			const key = candidate.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
			if (taken.has(key)) continue;
			taken.add(key);
			return `${candidate}.${extension}`;
		}
	});
}
