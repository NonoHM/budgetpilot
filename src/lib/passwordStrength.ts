import { ZxcvbnFactory } from '@zxcvbn-ts/core';
import * as common from '@zxcvbn-ts/language-common';
import * as en from '@zxcvbn-ts/language-en';
import * as fr from '@zxcvbn-ts/language-fr';

// About 1 MB of word lists: import this file with `import()` and only once somebody is choosing a
// password. The rating is made here, in the browser, and the password goes nowhere.
const estimator = new ZxcvbnFactory({
	graphs: common.adjacencyGraphs,
	dictionary: { ...common.dictionary, ...en.dictionary, ...fr.dictionary }
});

/** What makes a password easy to guess, the one worth saying first. */
export type Weakness =
	'personal' | 'common' | 'keyboard' | 'repeat' | 'sequence' | 'date' | 'words';
export type Strength = { level: 'weak' | 'fair' | 'strong'; weakness: Weakness | null };

const BY_PATTERN: Record<string, Weakness> = {
	spatial: 'keyboard',
	repeat: 'repeat',
	sequence: 'sequence',
	date: 'date'
};

/** `words`: what a guesser would know of the account, its address first. */
export function rateStrength(password: string, words: string[]): Strength {
	const { score, sequence } = estimator.check(password, words);
	if (score >= 4) return { level: 'strong', weakness: null };
	if (score === 3) return { level: 'fair', weakness: 'words' };

	if (sequence.some((match) => match.dictionaryName === 'userInputs')) {
		return { level: 'weak', weakness: 'personal' };
	}
	const longest = [...sequence].sort((a, b) => b.token.length - a.token.length)[0];
	const listed = String(longest?.dictionaryName ?? '').startsWith('passwords');
	return {
		level: 'weak',
		weakness: listed ? 'common' : (BY_PATTERN[longest?.pattern ?? ''] ?? 'words')
	};
}
