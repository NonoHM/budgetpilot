/** In UTF-16 units, as an input's `maxlength` counts. Under the 191 characters MariaDB holds. */
export const PERSON_NAME_MAX = 100;

// Line breaks, and the marks that turn the text around them the other way: the email printed beside
// the name must stay readable. Then the Hangul fillers, letters that draw nothing. The joiners that some scripts spell with are kept.
const REFUSED =
	/[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069\u200e\u200f\u061c\u115f\u1160\u3164\uffa0]/u;

/**
 * A first or last name as stored, null when there is none, false when it is refused. A stored name
 * reads back as itself, which is how a restore checks one.
 */
export function parsePersonName(raw: string): string | null | false {
	// Measured before `normalize`, which takes seconds on a long run of accents.
	if (raw.length > 4 * PERSON_NAME_MAX) return false;
	const name = raw.trim().replace(/\s+/g, ' ').normalize('NFC');
	if (!name) return null;
	const readable = name.isWellFormed() && !REFUSED.test(name) && /\p{L}/u.test(name);
	return readable && name.length <= PERSON_NAME_MAX ? name : false;
}

/** How a member is called on screen, or null when they gave no name. */
export function personName(member: {
	firstName: string | null;
	lastName: string | null;
}): string | null {
	return [member.firstName, member.lastName].filter(Boolean).join(' ') || null;
}

/** The first letter of the first word and of the last one. */
export function nameInitials(name: string): string {
	const words = name.split(' ');
	return [words[0], ...words.slice(1).slice(-1)]
		.map((word) => [...word][0]?.toUpperCase() ?? '')
		.join('');
}
