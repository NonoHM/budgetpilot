import { describe, expect, it } from 'vitest';
import { nameInitials, parsePersonName, PERSON_NAME_MAX, personName } from './personName';

describe('parsePersonName', () => {
	it.each([
		['  Paul ', 'Paul'],
		['Jean  \t Paul', 'Jean Paul'],
		["O'Brien-Šťastný", "O'Brien-Šťastný"],
		// A letter and its accent apart are stored as one, so a search finds the name either way.
		['Zoe\u0308', 'Zo\u00eb'],
		['李', '李'],
		// The joiner that Persian spelling needs.
		['علی\u200cرضا', 'علی\u200cرضا'],
		['a'.repeat(PERSON_NAME_MAX), 'a'.repeat(PERSON_NAME_MAX)]
	])('keeps %j as %j', (typed, stored) => expect(parsePersonName(typed)).toBe(stored));

	it.each(['', '   ', '\t'])('reads %j as no name', (typed) =>
		expect(parsePersonName(typed)).toBeNull()
	);

	it.each([
		['one character too many', 'a'.repeat(PERSON_NAME_MAX + 1)],
		['a control character', 'Pa\u0000ul'],
		// It would turn the email printed after it around.
		['a direction override', 'Paul\u202e'],
		['a direction isolate', 'Paul\u2066'],
		['half of an emoji', 'Paul\ud83d'],
		['nothing to read', '\u200c'],
		['a letter that draws nothing', '\u3164'],
		['no letter', '--']
	])('refuses %s', (_why, typed) => expect(parsePersonName(typed)).toBe(false));

	it('gives back what it has already stored', () => {
		const stored = parsePersonName(' Zoe\u0308  Anne ') as string;
		expect(parsePersonName(stored)).toBe(stored);
	});

	it('answers at once on a megabyte of accents', () => {
		const before = performance.now();
		expect(parsePersonName('e' + '\u0301'.repeat(1_000_000))).toBe(false);
		expect(performance.now() - before).toBeLessThan(200);
	});
});

describe('personName', () => {
	it.each([
		['Paul', 'Mercier', 'Paul Mercier'],
		['Paul', null, 'Paul'],
		[null, 'Mercier', 'Mercier'],
		[null, null, null]
	])('writes %j and %j as %j', (firstName, lastName, shown) =>
		expect(personName({ firstName, lastName })).toBe(shown)
	);
});

describe('nameInitials', () => {
	it.each([
		['Paul Mercier', 'PM'],
		['Jean Paul de la Tour', 'JT'],
		['paul', 'P'],
		['𝒫aul Mercier', '𝒫M']
	])('takes from %j the letters %j', (name, initials) => expect(nameInitials(name)).toBe(initials));
});
