import { readFileSync } from 'node:fs';
import type { Cookies } from '@sveltejs/kit';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/server/db', () => ({ prisma: {} }));

const { areSecureCookiesEnabled, cookieTransport } = await import('./cookieTransport');
const { clearSessionCookie, getSessionCookieOptions } = await import('./auth');
const { clearMfaChallengeCookie } = await import('./auth/mfaChallenge');
const { clearDeviceCookie, setDeviceCookie } = await import('./alerts/devices');
const { productionSourceFiles } = await import('./security/sourceScan');

// #2020: Safari before version 27 refuses a Secure cookie over http, on this machine's own
// address too, so the default install could not be signed in to. Nothing else loses the flag.
describe('cookieTransport, from the address people type', () => {
	afterEach(() => {
		vi.unstubAllEnvs();
	});

	it.each([
		// This machine, over http: the flag goes, whatever PUBLIC_INSTANCE says short of "false"
		// (.env.example writes PUBLIC_INSTANCE=true into every install).
		['http://localhost:3000', 'true', 'local'],
		['http://localhost:3000', undefined, 'local'],
		['http://localhost', 'ture', 'local'],
		[' http://LOCALHOST:3000/ ', 'true', 'local'],
		['http://127.0.0.1:3000', 'true', 'local'],
		['http://[::1]:3000', 'true', 'local'],
		// The explicit opt-out keeps its own state, and its warning.
		['http://localhost:3000', 'false', 'lan'],
		['http://192.168.1.42:3000', 'false', 'lan'],
		['https://budget.example.test', 'false', 'lan'],
		// Everything else stays Secure.
		['https://budget.example.test', 'true', 'secure'],
		['https://localhost:3000', 'true', 'secure'],
		['https://127.0.0.1', undefined, 'secure'],
		['http://192.168.1.42:3000', 'true', 'secure'],
		['http://budget.lan', undefined, 'secure'],
		['http://0.0.0.0:3000', 'true', 'secure'],
		// Names that only look like this machine.
		['http://localhost.example.test', 'true', 'secure'],
		['http://example.test/localhost', 'true', 'secure'],
		['http://localhost@example.test', 'true', 'secure'],
		['http://127.0.0.1.example.test', 'true', 'secure'],
		// No usable address: fail-secure.
		[undefined, undefined, 'secure'],
		['', 'true', 'secure'],
		['localhost:3000', 'true', 'secure'],
		['not a url', 'true', 'secure']
	])('ORIGIN=%j PUBLIC_INSTANCE=%j => %s', (origin, publicInstance, expected) => {
		vi.stubEnv('ORIGIN', origin);
		vi.stubEnv('PUBLIC_INSTANCE', publicInstance);

		expect(cookieTransport()).toBe(expected);
		expect(areSecureCookiesEnabled()).toBe(expected === 'secure');
		expect(getSessionCookieOptions(new Date(0))).toEqual({
			httpOnly: true,
			sameSite: 'lax',
			secure: expected === 'secure',
			path: '/',
			expires: new Date(0)
		});
	});
});

// SvelteKit adds `secure: true` to a deletion that does not say, except on http://localhost. Over
// http at any other address the browser refuses that answer and keeps the cookie after sign-out.
describe('a cookie is removed with the flag it is written with', () => {
	afterEach(() => {
		vi.unstubAllEnvs();
	});

	it.each([
		['https://budget.example.test', 'true', true],
		['http://192.168.1.42:3000', 'false', false],
		['http://127.0.0.1:3000', 'true', false]
	])('ORIGIN=%s PUBLIC_INSTANCE=%s => secure %s', (origin, publicInstance, secure) => {
		vi.stubEnv('ORIGIN', origin);
		vi.stubEnv('PUBLIC_INSTANCE', publicInstance);
		const cookies = { set: vi.fn(), delete: vi.fn() };

		clearSessionCookie(cookies as unknown as Cookies);
		clearMfaChallengeCookie(cookies as unknown as Cookies);
		clearDeviceCookie(cookies as unknown as Cookies);
		setDeviceCookie(cookies as unknown as Cookies, 'device-1');

		expect(cookies.delete.mock.calls).toEqual([
			['budgetpilot_session', { path: '/', secure }],
			['budgetpilot_mfa_pending', { path: '/', secure }],
			['bp-alert-device', { path: '/', secure }]
		]);
		expect(cookies.set.mock.calls[0][2]).toMatchObject({ secure });
	});

	// A new cookie that forgets the flag falls back on SvelteKit's default, and nothing else says so.
	it('every cookie the server writes or removes states the flag', () => {
		const statesIt =
			/secure: areSecureCookiesEnabled\(\)|getSessionCookieOptions\(|getChallengeCookieOptions\(/;
		const calls = productionSourceFiles().flatMap((path) =>
			[...readFileSync(path, 'utf8').matchAll(/\bcookies\s*\.(?:set|delete)\(.*?\);/gs)].map(
				([call]) => ({ path, call })
			)
		);

		expect(calls.filter(({ call }) => !statesIt.test(call))).toEqual([]);
		// Calibration: the scan reads the seven writes and five removals of today.
		expect(calls).toHaveLength(12);
	});
});
