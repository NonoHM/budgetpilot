import { describe, expect, it } from 'vitest';
import { isShortcut } from './shortcut';

describe('isShortcut', () => {
	const press = (over = {}) => ({
		key: 'b',
		ctrlKey: false,
		metaKey: false,
		shiftKey: false,
		altKey: false,
		repeat: false,
		...over
	});

	it.each([
		['Ctrl+B', press({ ctrlKey: true }), false, true],
		['Ctrl+B with Caps Lock', press({ key: 'B', ctrlKey: true }), false, true],
		['Command+B on a Mac', press({ metaKey: true }), true, true],
		// On a Mac, Ctrl+B moves the caret back one character.
		['Ctrl+B on a Mac', press({ ctrlKey: true }), true, false],
		['the Windows key', press({ metaKey: true }), false, false],
		['a held key', press({ ctrlKey: true, repeat: true }), false, false],
		['another letter', press({ key: 'n', ctrlKey: true }), false, false]
	])('%s', (_name, event, mac, expected) => {
		expect(isShortcut(event, 'b', mac)).toBe(expected);
	});
});
