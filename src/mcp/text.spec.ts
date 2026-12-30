import { describe, expect, it } from 'vitest';
import { visibleJson } from './text';

describe('the text an assistant reads (#1636)', () => {
	it('shows each invisible character, and loses none', () => {
		// Tag letters, which spell a hidden sentence, then a joiner, a direction override and selectors.
		const hidden = '\u{E0049}\u{E0047}\u200B\u200D\u202E\uFE01\u{E0101}\u00AD\u2060\uFEFF';
		// Then letters and marks that draw nothing, and a selector that has no emoji to color.
		const blank = '\u3164\uFFA0\u115F\u034F\u17B4\u180B\u2800\u2028a\uFE0F';
		const value = { label: `Shop${hidden}${blank}`, amount: '-1.00' };
		const shown = visibleJson(value);
		expect(shown).toMatch(/^[\x20-\x7E]+$/);
		expect(shown).toContain('Shop\\udb40\\udc49');
		expect(JSON.parse(shown)).toEqual(value);
	});

	it('leaves letters of every script, and emoji, as they are', () => {
		const value = { name: 'Café 東京 مطعم 🍞 ❤️ 1️⃣ ½' };
		expect(visibleJson(value)).toBe(JSON.stringify(value));
	});
});
