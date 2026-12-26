import { describe, expect, it } from 'vitest';
import { isNavCollapsed, NAV_COLUMN_COOKIE, navColumnCookie } from './navColumn';

describe('navColumn', () => {
	it('reads only the listed value as collapsed', () => {
		expect(isNavCollapsed('collapsed')).toBe(true);
		for (const raw of ['expanded', 'COLLAPSED', '"><b>x', '', undefined]) {
			expect(isNavCollapsed(raw), String(raw)).toBe(false);
		}
	});

	it('writes a value its own reader understands, for a year, on every path', () => {
		for (const collapsed of [true, false]) {
			const [pair, ...attributes] = navColumnCookie(collapsed, false).split('; ');
			const [name, value] = pair.split('=');
			expect(name).toBe(NAV_COLUMN_COOKIE);
			expect(isNavCollapsed(value)).toBe(collapsed);
			expect(attributes).toEqual(['path=/', 'max-age=31536000', 'samesite=lax']);
		}
	});

	it('marks the cookie Secure over HTTPS only', () => {
		expect(navColumnCookie(true, true).split('; ')).toContain('secure');
		expect(navColumnCookie(true, false).split('; ')).not.toContain('secure');
	});
});
