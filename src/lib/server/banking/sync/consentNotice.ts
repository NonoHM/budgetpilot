import * as m from '$lib/paraglide/messages';

/** What a screen says of the consents a deletion could not withdraw (#832): one line per bank. */
export function consentsKeptNotice(banks: string[]): { lines: string[]; help: string } {
	return {
		lines: banks.map((bank) => m.bank_consent_kept({ bank })),
		help: m.bank_consent_kept_help()
	};
}
