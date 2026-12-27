import { describe, expect, it, vi } from 'vitest';
import { assertAlertChannelsConfigured } from './channels';
import {
	alertPushOrigins,
	assertAlertPushOriginsConfigured,
	parsePushAddress,
	proposePushAddress,
	pushServices
} from './pushTarget';

const LISTED = {
	BP_ALERT_PUSH_ORIGINS: 'https://ntfy.sh, http://gotify:8080,https://apprise.example.test'
};
const read = (address: string, env: Record<string, string> = LISTED) =>
	parsePushAddress(address, env);

describe('a channel the operator closed (#1737)', () => {
	it('refuses its addresses, names it, and leaves the others open', () => {
		const env = { ...LISTED, BP_ALERT_GOTIFY: 'off' };
		expect(read('http://gotify:8080/message?token=A1b2', env)).toEqual({
			refused: 'channel',
			service: 'gotify',
			origin: 'http://gotify:8080'
		});
		expect(read('https://ntfy.sh/topic', env)).toHaveProperty('target');
	});

	it('is not offered, nor is one with no server listed for it', () => {
		expect(pushServices(LISTED)).toEqual(['ntfy', 'gotify', 'apprise']);
		expect(pushServices({ ...LISTED, BP_ALERT_APPRISE: 'off' })).toEqual(['ntfy', 'gotify']);
		expect(pushServices({})).toEqual(['ntfy']);
		expect(pushServices({ BP_ALERT_NTFY: 'off' })).toEqual([]);
		expect(pushServices({ BP_ALERT_PUSH_ORIGINS: 'off' })).toEqual([]);
	});

	it('proposes no topic once ntfy is closed', () => {
		const env = { RATE_LIMIT_HASH_SECRET: 'b6'.repeat(32) };
		expect(proposePushAddress('member', null, 'session', env)).toMatch(/^https:\/\/ntfy\.sh\//);
		expect(
			proposePushAddress('member', null, 'session', { ...env, BP_ALERT_NTFY: 'off' })
		).toBeNull();
	});

	it('is refused at boot when neither on nor off', () => {
		vi.stubEnv('BP_ALERT_NTFY', 'no');
		expect(assertAlertChannelsConfigured).toThrow(/^BP_ALERT_NTFY must be one of on, off/);
		vi.unstubAllEnvs();
	});
});

describe('BP_ALERT_PUSH_ORIGINS', () => {
	it('is ntfy.sh over https until an operator says otherwise, and off empties it', () => {
		expect(alertPushOrigins({})).toEqual(['https://ntfy.sh']);
		expect(alertPushOrigins({ BP_ALERT_PUSH_ORIGINS: ' ' })).toEqual(['https://ntfy.sh']);
		expect(alertPushOrigins({ BP_ALERT_PUSH_ORIGINS: 'off' })).toEqual([]);
		expect(alertPushOrigins(LISTED)).toEqual([
			'https://ntfy.sh',
			'http://gotify:8080',
			'https://apprise.example.test'
		]);
	});

	// An entry read as something else than what was typed would open more than the operator meant.
	it.each([
		'ntfy.sh',
		'https://ntfy.sh/topic',
		'https://ntfy.sh,',
		'ftp://ntfy.sh',
		'https://a@ntfy.example.test',
		'off,https://ntfy.sh',
		'https://*.example.test'
	])('stops the start on %s, naming the variable', (value) => {
		expect(() => assertAlertPushOriginsConfigured({ BP_ALERT_PUSH_ORIGINS: value })).toThrow(
			/^BP_ALERT_PUSH_ORIGINS must be/
		);
	});

	it('accepts the default, off and a list', () => {
		for (const env of [{}, { BP_ALERT_PUSH_ORIGINS: 'off' }, LISTED])
			expect(() => assertAlertPushOriginsConfigured(env)).not.toThrow();
	});
});

describe('parsePushAddress', () => {
	it('recognises the service from the address', () => {
		expect(read('https://ntfy.sh/my-Topic_1')).toEqual({
			target: {
				service: 'ntfy',
				origin: 'https://ntfy.sh',
				topic: 'my-Topic_1',
				authorization: null
			}
		});
		expect(read('https://ntfy.sh/private?auth=QmVhcmVyIHRrXzE')).toEqual({
			target: {
				service: 'ntfy',
				origin: 'https://ntfy.sh',
				topic: 'private',
				authorization: 'Bearer tk_1'
			}
		});
		expect(read('http://gotify:8080/message?token=AbC.123_x-y')).toEqual({
			target: { service: 'gotify', origin: 'http://gotify:8080', token: 'AbC.123_x-y' }
		});
		expect(read('https://apprise.example.test/notify/home/')).toEqual({
			target: { service: 'apprise', origin: 'https://apprise.example.test', key: 'home' }
		});
	});

	it('takes an address typed without its scheme as https', () => {
		expect(read(' ntfy.sh/topic ')).toMatchObject({ target: { origin: 'https://ntfy.sh' } });
	});

	// Each differs from a listed origin by one part: scheme, port, host, or a look-alike.
	it.each([
		'http://ntfy.sh/topic',
		'https://ntfy.sh:8443/topic',
		'http://gotify/message?token=a',
		'http://127.0.0.1:8080/message?token=a',
		'http://169.254.169.254/latest',
		'http://[::1]:8080/topic',
		'http://2130706433/topic',
		'https://ntfy.sh.example.test/topic',
		'https://evil.example.test/topic'
	])('refuses %s: the origin is not listed', (address) => {
		expect(read(address)).toEqual({ refused: 'origin', origin: new URL(address).origin });
	});

	it.each([
		'',
		'https://ntfy.sh',
		'https://ntfy.sh/',
		'https://ntfy.sh/a/b',
		'https://ntfy.sh/a%2Fb',
		'https://ntfy.sh/topic?title=x',
		'https://ntfy.sh/topic?auth=a&auth=b',
		'https://ntfy.sh/topic?auth=a%0Ab',
		// « Bearer a » then a line break and another header.
		`https://ntfy.sh/topic?auth=${Buffer.from('Bearer a\r\nX: b').toString('base64url')}`,
		`https://ntfy.sh/${'a/../'.repeat(500)}topic`,
		'https://ntfy.sh/topic#x',
		'https://user:secret@apprise.example.test/topic',
		`https://ntfy.sh/${'a'.repeat(65)}`,
		'http://gotify:8080/message?token=',
		'http://gotify:8080/admin/message?token=a',
		'https://apprise.example.test/notify/a/b',
		'https://apprise.example.test/notify/a?tag=x',
		'file:///etc/passwd',
		'ntfy://ntfy.sh/topic',
		'not an address'
	])('refuses %s: not an address of a known service', (address) => {
		expect(read(address)).toEqual({ refused: 'address' });
	});

	it('reaches nothing once push is off', () => {
		expect(read('https://ntfy.sh/topic', { BP_ALERT_PUSH_ORIGINS: 'off' })).toEqual({
			refused: 'origin',
			origin: 'https://ntfy.sh'
		});
	});
});

describe('proposePushAddress', () => {
	const SECRET = { RATE_LIMIT_HASH_SECRET: 'c4'.repeat(32) };
	const propose = (env: object = {}, userId = 'a', seed: string | null = null, session = 's') =>
		proposePushAddress(userId, seed, session, { ...SECRET, ...env });

	// The member copies the topic, leaves for the ntfy app and may come back to a page loaded again.
	it('proposes the same unguessable topic each time, until the seed or the session changes', () => {
		const first = propose();
		expect(first).toMatch(/^https:\/\/ntfy\.sh\/budgetpilot-[0-9a-f]{32}$/);
		expect(read(first!)).toMatchObject({ target: { service: 'ntfy' } });
		expect(propose()).toBe(first);
		const others = [
			propose({}, 'b'),
			propose({}, 'a', 'drawn-again'),
			propose({}, 'a', null, 'another'),
			propose({ RATE_LIMIT_HASH_SECRET: 'c5'.repeat(32) })
		];
		expect(new Set([first, ...others]).size).toBe(5);
	});

	it('finds a self-hosted ntfy by its name, and proposes nothing where none is listed', () => {
		expect(propose({ BP_ALERT_PUSH_ORIGINS: 'https://push.example.test,http://ntfy:80' })).toMatch(
			/^http:\/\/ntfy\/budgetpilot-/
		);
		expect(propose({ BP_ALERT_PUSH_ORIGINS: 'https://gotify.example.test' })).toBeNull();
		expect(propose({ BP_ALERT_PUSH_ORIGINS: 'off' })).toBeNull();
	});
});
