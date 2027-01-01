import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	EXPENSE_COLOR_COOKIE,
	GAIN_COLOR_COOKIE,
	PRIMARY_LOOK_COOKIE,
	THEME_COOKIE,
	readExpenseColor,
	readGainColor,
	readPrimaryLook,
	readTheme,
	writeExpenseColor,
	writeGainColor,
	writePrimaryLook,
	writeTheme
} from './appearance';

function cookiesWith(value: string | undefined) {
	return {
		get: vi.fn((name: string) => (name === PRIMARY_LOOK_COOKIE ? value : undefined)),
		set: vi.fn()
	};
}

// #1237. The cookie is the only store of the look: per browser, the way the language rides on
// PARAGLIDE_LOCALE. Both directions go through the closed list.
describe('readPrimaryLook', () => {
	it('reads a listed look from its cookie', () => {
		expect(readPrimaryLook(cookiesWith('classic'))).toBe('classic');
	});

	it('falls back to lime with no cookie or an unlisted value', () => {
		expect(readPrimaryLook(cookiesWith(undefined))).toBe('lime');
		expect(readPrimaryLook(cookiesWith('red'))).toBe('lime');
	});
});

describe('writePrimaryLook', () => {
	afterEach(() => {
		vi.unstubAllEnvs();
	});

	it('sets a listed look for a year, httpOnly, lax, secure by default', () => {
		const cookies = cookiesWith(undefined);

		expect(writePrimaryLook(cookies, 'classic')).toBe('classic');
		expect(cookies.set).toHaveBeenCalledWith(PRIMARY_LOOK_COOKIE, 'classic', {
			path: '/',
			httpOnly: true,
			sameSite: 'lax',
			secure: true,
			maxAge: 60 * 60 * 24 * 365
		});
	});

	it('follows PUBLIC_INSTANCE=false like the session cookie', () => {
		vi.stubEnv('PUBLIC_INSTANCE', 'false');
		const cookies = cookiesWith(undefined);

		writePrimaryLook(cookies, 'lime');
		expect(cookies.set.mock.calls[0][2]).toMatchObject({ secure: false });
	});

	it.each([null, '', 'black', 'Classic', 'lime '])('refuses %j and writes nothing', (raw) => {
		const cookies = cookiesWith(undefined);

		expect(writePrimaryLook(cookies, raw)).toBeNull();
		expect(cookies.set).not.toHaveBeenCalled();
	});
});

// #1462. The theme cookie: same store, same rules as the look above.
describe('readTheme / writeTheme', () => {
	function themeCookies(value: string | undefined) {
		return {
			get: vi.fn((name: string) => (name === THEME_COOKIE ? value : undefined)),
			set: vi.fn()
		};
	}

	it('reads a listed theme and falls back to system otherwise', () => {
		expect(THEME_COOKIE).toBe('bp-theme');
		expect(readTheme(themeCookies('dark'))).toBe('dark');
		expect(readTheme(themeCookies(undefined))).toBe('system');
		expect(readTheme(themeCookies('sepia'))).toBe('system');
	});

	it('sets a listed theme with the same cookie options as the look', () => {
		const cookies = themeCookies(undefined);

		expect(writeTheme(cookies, 'dark')).toBe('dark');
		expect(cookies.set).toHaveBeenCalledWith(THEME_COOKIE, 'dark', {
			path: '/',
			httpOnly: true,
			sameSite: 'lax',
			secure: true,
			maxAge: 60 * 60 * 24 * 365
		});
	});

	it.each([null, '', 'Dark', 'sepia'])('refuses %j and writes nothing', (raw) => {
		const cookies = themeCookies(undefined);

		expect(writeTheme(cookies, raw)).toBeNull();
		expect(cookies.set).not.toHaveBeenCalled();
	});
});

// #2052. The colours of money, per browser like the look and the theme.
describe.each([
	{
		name: 'income',
		cookie: GAIN_COLOR_COOKIE,
		read: readGainColor,
		write: writeGainColor,
		standard: 'green',
		other: 'blue'
	},
	{
		name: 'expense',
		cookie: EXPENSE_COLOR_COOKIE,
		read: readExpenseColor,
		write: writeExpenseColor,
		standard: 'red',
		other: 'plum'
	}
])('the $name colour', ({ cookie, read, write, standard, other }) => {
	const cookies = (value?: string) => ({
		get: vi.fn((name: string) => (name === cookie ? value : undefined)),
		set: vi.fn()
	});

	it('reads a listed colour, and the default for anything else', () => {
		expect(read(cookies(other))).toBe(other);
		expect(read(cookies('#1a7f5a'))).toBe('#1a7f5a');
		expect(read(cookies())).toBe(standard);
		expect(read(cookies('"><b>'))).toBe(standard);
	});

	it('writes a listed colour for a year, and refuses the rest', () => {
		const jar = cookies();
		expect(write(jar, other)).toBe(other);
		expect(jar.set).toHaveBeenCalledWith(
			cookie,
			other,
			expect.objectContaining({ httpOnly: true, sameSite: 'lax', maxAge: 60 * 60 * 24 * 365 })
		);

		const refused = cookies();
		for (const raw of [null, '', 'teal', 'Blue', 'Plum']) expect(write(refused, raw)).toBeNull();
		expect(refused.set).not.toHaveBeenCalled();
	});
});
