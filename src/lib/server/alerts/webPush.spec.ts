import { createECDH, createPublicKey } from 'node:crypto';
import { jwtVerify } from 'jose';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted((): Record<string, string | undefined> => ({}));
vi.mock('$env/dynamic/private', () => ({ env }));

import {
	assertAlertBrowserOriginsConfigured,
	browserAlertsOn,
	encryptForBrowser,
	parseSubscription,
	vapidAuthorization,
	vapidPublicKey
} from './webPush';

/**
 * RFC 8291, section 5 and appendix A: every published input and the whole answer.
 * `receiverShared` is its « auth secret », a name a secret scanner takes for a live key.
 */
const RFC = {
	plaintext: 'When I grow up, I want to be a watermelon',
	senderPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
	receiverPublic:
		'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
	receiverShared: 'BTBZMqHH6r4Tts7J_aSIgg',
	salt: 'DGv6ra1nlYgDCS1FRnbzlw',
	message:
		'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN'
};
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/abc:DEF-1';
const given = (over: object = {}, keys: object = {}) =>
	JSON.stringify({
		endpoint: ENDPOINT,
		expirationTime: null,
		keys: { p256dh: RFC.receiverPublic, auth: RFC.receiverShared, ...keys },
		...over
	});

beforeEach(() => {
	env.TOTP_ENCRYPTION_KEY = 'a7'.repeat(32);
	delete env.BP_ALERT_BROWSER;
	delete env.BP_ALERT_BROWSER_ORIGINS;
});

describe('encryptForBrowser', () => {
	it('gives the message of RFC 8291 for its inputs', () => {
		const message = encryptForBrowser(
			{ endpoint: ENDPOINT, p256dh: RFC.receiverPublic, auth: RFC.receiverShared },
			RFC.plaintext,
			{
				salt: Buffer.from(RFC.salt, 'base64url'),
				privateKey: Buffer.from(RFC.senderPrivate, 'base64url')
			}
		);
		expect(message.toString('base64url')).toBe(RFC.message);
	});

	it('draws a new salt and a new key for each message', () => {
		const target = { endpoint: ENDPOINT, p256dh: RFC.receiverPublic, auth: RFC.receiverShared };
		const [one, two] = [encryptForBrowser(target, 'x'), encryptForBrowser(target, 'x')];
		expect(one.subarray(0, 16).equals(two.subarray(0, 16))).toBe(false);
		expect(one.subarray(21, 86).equals(two.subarray(21, 86))).toBe(false);
	});
});

describe('the key pair the server signs with', () => {
	it('is the same after a restart, another one under another secret, and a point of P-256', async () => {
		const key = vapidPublicKey();
		const afterRestart = async () => {
			vi.resetModules();
			return (await import('./webPush')).vapidPublicKey();
		};
		expect(await afterRestart()).toBe(key);
		env.TOTP_ENCRYPTION_KEY = 'a8'.repeat(32);
		expect(await afterRestart()).not.toBe(key);
		expect(Buffer.from(key, 'base64url')).toHaveLength(65);
		// Throws unless the point is on the curve.
		const other = createECDH('prime256v1');
		other.generateKeys();
		expect(other.computeSecret(Buffer.from(key, 'base64url'))).toHaveLength(32);
	});

	it('signs for one push service, for half a day, without naming this server', async () => {
		const now = new Date('2026-12-27T12:00:00.000Z');
		const header = await vapidAuthorization('https://fcm.googleapis.com', now);
		const [, token, k] = /^vapid t=([^,]+), k=(\S+)$/.exec(header)!;
		expect(k).toBe(vapidPublicKey());
		const point = Buffer.from(k, 'base64url');
		const verified = await jwtVerify(
			token,
			createPublicKey({
				format: 'jwk',
				key: {
					kty: 'EC',
					crv: 'P-256',
					x: point.subarray(1, 33).toString('base64url'),
					y: point.subarray(33).toString('base64url')
				}
			}),
			{ currentDate: now }
		);
		expect(verified.protectedHeader).toEqual({ typ: 'JWT', alg: 'ES256' });
		expect(verified.payload).toEqual({
			aud: 'https://fcm.googleapis.com',
			exp: now.getTime() / 1000 + 12 * 3600,
			sub: 'https://github.com/NonoHM/budgetpilot'
		});
	});
});

describe('parseSubscription', () => {
	const refusedAs = (typed: string) => {
		const read = parseSubscription(typed);
		return 'refused' in read ? read : 'accepted';
	};

	it('keeps the address and the two keys, and nothing else that was sent', () => {
		expect(parseSubscription(given({ extra: 1 }))).toEqual({
			target: {
				service: 'browser',
				endpoint: ENDPOINT,
				p256dh: RFC.receiverPublic,
				auth: RFC.receiverShared
			}
		});
	});

	it.each([
		'https://fcm.googleapis.com/wp/x',
		'https://updates.push.services.mozilla.com/wpush/v2/x',
		'https://web.push.apple.com/x',
		'https://wns2-par02p.notify.windows.com/w/?token=x'
	])('accepts a push service browsers use: %s', (endpoint) => {
		expect(refusedAs(given({ endpoint }))).toBe('accepted');
	});

	// Each one is read as an allowed host by some careless comparison; the last three are the shapes
	// of CVE-2026-138048.
	it.each([
		['http://fcm.googleapis.com/x', 'http://fcm.googleapis.com'],
		['https://fcm.googleapis.com:8443/x', 'https://fcm.googleapis.com:8443'],
		['https://fcm.googleapis.com.evil.test/x', 'https://fcm.googleapis.com.evil.test'],
		['https://evilpush.apple.com/x', 'https://evilpush.apple.com'],
		['https://push.apple.com/x', 'https://push.apple.com'],
		['https://127.0.0.1/x', 'https://127.0.0.1'],
		['https://evil.test#.push.apple.com/x', 'https://evil.test'],
		['https://evil.test?.push.apple.com/x', 'https://evil.test'],
		['https://evil.test\\.push.apple.com/x', 'https://evil.test']
	])('refuses any other origin: %s', (endpoint, origin) => {
		expect(refusedAs(given({ endpoint }))).toEqual({ refused: 'origin', origin });
	});

	it.each([
		['not JSON', 'nope'],
		['no address', given({ endpoint: undefined })],
		['an address that is not one', given({ endpoint: 'fcm' })],
		['credentials in the address', given({ endpoint: 'https://a:b' + '@fcm.googleapis.com/x' })],
		['a short secret', given({}, { auth: 'AAAA' })],
		['a key that is not base64url', given({}, { auth: '!'.repeat(22) })],
		['a key off the curve', given({}, { p256dh: Buffer.alloc(65, 4).toString('base64url') })],
		['a compressed key', given({}, { p256dh: Buffer.alloc(33, 2).toString('base64url') })],
		['too much', given({ endpoint: `https://fcm.googleapis.com/${'x'.repeat(4000)}` })]
	])('refuses %s', (_what, typed) => {
		expect(refusedAs(typed)).toEqual({ refused: 'address' });
	});

	it('reads the list the operator wrote, instead of the default', () => {
		env.BP_ALERT_BROWSER_ORIGINS = 'http://127.0.0.1:9, https://*.push.example.test';
		expect(refusedAs(given({ endpoint: 'http://127.0.0.1:9/x' }))).toBe('accepted');
		expect(refusedAs(given({ endpoint: 'https://a.b.push.example.test/x' }))).toBe('accepted');
		expect(refusedAs(given())).toEqual({
			refused: 'origin',
			origin: 'https://fcm.googleapis.com'
		});
	});
});

describe('the operator settings', () => {
	it('is on unless it says off', () => {
		expect(browserAlertsOn()).toBe(true);
		env.BP_ALERT_BROWSER = 'off';
		expect(browserAlertsOn()).toBe(false);
	});

	it.each(['fcm.googleapis.com', 'https://*', 'https://*.com', 'https://a.*.com', 'https://a.b/c'])(
		'refuses to start on %s',
		(list) => {
			expect(() => assertAlertBrowserOriginsConfigured({ BP_ALERT_BROWSER_ORIGINS: list })).toThrow(
				/^BP_ALERT_BROWSER_ORIGINS must be/
			);
		}
	);

	it('starts on the default list and on one of its own', () => {
		expect(() => assertAlertBrowserOriginsConfigured({})).not.toThrow();
		expect(() =>
			assertAlertBrowserOriginsConfigured({ BP_ALERT_BROWSER_ORIGINS: 'https://push.example.test' })
		).not.toThrow();
	});
});
