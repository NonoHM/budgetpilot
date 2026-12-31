import { describe, expect, it } from 'vitest';
import { MAX_NOTE_LENGTH, normalizeNote } from './transactionNote';

describe('normalizeNote', () => {
	it.each([
		// A form sends every line break as CR LF, and the field shows it as LF.
		['keeps the lines, as the field shows them', ' Gift for\r\nMarie\r', 'Gift for\nMarie'],
		['drops what PostgreSQL refuses, and keeps a tab', 'a\u0000b\u0007\tc', 'ab\tc'],
		['repairs half an emoji', 'a\ud83d', 'a\ufffd'],
		['keeps an emoji made of several', '👩‍👧', '👩‍👧'],
		['reads a note nobody can see as none', ' \u200b\u2060\n ', ''],
		['reads nothing as none', null, '']
	])('%s', (_name, raw, expected) => {
		expect(normalizeNote(raw)).toBe(expected);
	});

	it('leaves the length to the caller, counted once cleaned', () => {
		expect(normalizeNote('é\r\n'.repeat(MAX_NOTE_LENGTH))).toHaveLength(2 * MAX_NOTE_LENGTH - 1);
	});
});
