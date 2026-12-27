import { scryptSync } from 'node:crypto';
import * as m from '$lib/paraglide/messages';
import { readIntegerSetting } from '$lib/server/env/readSetting';
import { configuredOrigin } from '$lib/server/origin';
// Built by scripts/common-passwords.mjs, which says what is in it and why it is hashed.
import commonPasswordHashes from './commonPasswords.txt?raw';

/**
 * THE ONE POLICY FOR A PASSWORD SOMEBODY CHOOSES (#824, #511, #244). Registration, the forced change
 * and Settings all call `refuseNewPassword`; `passwordPolicy.spec.ts` fails on a door that does not.
 * Signing in never does: a password stored before a rule existed keeps working.
 *
 * It asks for no kind of character (ASVS v5.0.0-6.2.5) and never for a periodic change (6.2.10).
 */
export type PasswordRefusal = 'too_short' | 'too_long' | 'common' | 'context';

/** bcrypt reads 72 bytes and ignores the rest, so a longer password would be cut silently. */
const MAX_BYTES = 72;
/**
 * The documented context-specific words (ASVS v5.0.0-6.1.2): this name, the instance's host name
 * parts, the account's address and its name part. A password is refused when fewer than
 * `MIN_BESIDE_CONTEXT` characters are left once they are taken out.
 */
const APP_NAME = 'budgetpilot';
const MIN_CONTEXT_WORD = 4;
const MIN_BESIDE_CONTEXT = 6;
const SEPARATORS = new Set([' ', '.', '_', '+', '-']);

/** The same call as in scripts/common-passwords.mjs; a change here needs the list rebuilt. */
const COMMON_PASSWORDS_SALT = 'budgetpilot common passwords';
let commonPasswords: Set<string> | undefined;
function commonPasswordSet(): Set<string> {
	commonPasswords ??= new Set(commonPasswordHashes.split(/\s+/).filter(Boolean));
	return commonPasswords;
}

export function commonPasswordCount(): number {
	return commonPasswordSet().size;
}

export function newPasswordMinLength(): number {
	return readIntegerSetting('BP_PASSWORD_MIN_LENGTH');
}

export function refuseNewPassword(
	password: string,
	account: { email: string }
): PasswordRefusal | null {
	// First, so everything below works on 72 bytes at most.
	if (Buffer.byteLength(password, 'utf8') > MAX_BYTES) return 'too_long';
	// Code points, as NIST SP 800-63B-4 section 3.1.1.2 counts them; `.length` counts an emoji as two.
	if ([...password].length < newPasswordMinLength()) return 'too_short';

	const lowered = password.toLowerCase();
	const entry = scryptSync(lowered, COMMON_PASSWORDS_SALT, 6).toString('hex');
	if (commonPasswordSet().has(entry)) return 'common';
	if (withoutContextWords(lowered, account.email).length < MIN_BESIDE_CONTEXT) {
		return 'context';
	}
	return null;
}

/** Why the password was refused, in words: NIST SP 800-63B-4 asks for the reason to be given. */
export function passwordRefusalMessage(refusal: PasswordRefusal): string {
	switch (refusal) {
		case 'too_short':
			return m.password_error_too_short({ min: newPasswordMinLength() });
		case 'too_long':
			return m.password_error_too_long();
		case 'common':
			return m.password_error_common();
		case 'context':
			return m.password_error_context();
	}
}

function withoutContextWords(lowered: string, email: string): string[] {
	const origin = configuredOrigin(process.env);
	return [
		email,
		email.split('@')[0],
		APP_NAME,
		...(origin ? new URL(origin).hostname.split('.') : [])
	]
		.map((word) => [...word.toLowerCase()].filter((letter) => !SEPARATORS.has(letter)))
		.filter((word) => word.length >= MIN_CONTEXT_WORD)
		.sort((a, b) => b.length - a.length)
		.reduce(without, [...lowered]);
}

/** Every `word` taken out of `text`, separators inside it included: « paul.mercier » is « paulmercier ». */
function without(text: string[], word: string[]): string[] {
	const kept: string[] = [];
	for (let start = 0; start < text.length;) {
		let at = start;
		let matched = 0;
		while (matched < word.length && at < text.length) {
			if (text[at] === word[matched]) matched++;
			else if (matched === 0 || !SEPARATORS.has(text[at])) break;
			at++;
		}
		if (matched === word.length) start = at;
		else kept.push(text[start++]);
	}
	return kept;
}
