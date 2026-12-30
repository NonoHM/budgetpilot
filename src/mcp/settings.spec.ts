import { describe, expect, it } from 'vitest';
import { mintAccessToken } from '$lib/server/auth/accessTokenFormat';
import { readSettings } from './settings';

const token = mintAccessToken();
const read = (url: string, more: Record<string, string> = {}) =>
	readSettings({ BUDGETPILOT_URL: url, BUDGETPILOT_TOKEN: token, ...more });

describe('the settings of the MCP server (#1636)', () => {
	it.each([
		['https://budget.example.com', 'https://budget.example.com'],
		[' https://budget.example.com/settings?tab=x ', 'https://budget.example.com'],
		['http://localhost:3000', 'http://localhost:3000'],
		['http://127.0.0.1:3000/', 'http://127.0.0.1:3000'],
		['http://[::1]:3000', 'http://[::1]:3000']
	])('takes %s', (url, origin) => {
		expect(read(url)).toEqual({ origin, token });
	});

	it.each([
		'http://budget.example.com',
		'http://192.168.1.10:3000',
		'http://localhost.evil.test',
		'http://127.0.0.1.evil.test'
	])('refuses to send the token in clear to %s, unless told to', (url) => {
		expect(() => read(url)).toThrow('BUDGETPILOT_ALLOW_HTTP');
		expect(() => read(url, { BUDGETPILOT_ALLOW_HTTP: 'false' })).toThrow('BUDGETPILOT_ALLOW_HTTP');
		expect(read(url, { BUDGETPILOT_ALLOW_HTTP: 'true' }).origin).toBe(new URL(url).origin);
	});

	it.each(['', 'budget.example.com', 'ftp://budget.example.com', 'file:///etc/passwd'])(
		'refuses the address « %s »',
		(url) => {
			expect(() => read(url)).toThrow('BUDGETPILOT_URL');
		}
	);

	it('refuses an address that holds a password, and does not repeat it', () => {
		expect(() => read('https://127.0.0.1:hunter2@evil.test')).toThrow(
			/^BUDGETPILOT_URL(?!.*hunter2)/
		);
	});

	it('refuses a token that is missing or mistyped, and does not repeat it', () => {
		const mistyped = `${token.slice(0, -1)}${token.endsWith('a') ? 'b' : 'a'}`;
		for (const given of ['', 'x', mistyped, `${token}\nx`]) {
			const act = () => read('https://budget.example.com', { BUDGETPILOT_TOKEN: given });
			expect(act).toThrow('BUDGETPILOT_TOKEN');
			if (given.length > 1) expect(act).not.toThrow(given);
		}
		expect(read('https://budget.example.com', { BUDGETPILOT_TOKEN: ` ${token}\n` }).token).toBe(
			token
		);
	});
});
