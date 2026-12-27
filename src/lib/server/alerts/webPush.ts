import {
	createCipheriv,
	createECDH,
	createPrivateKey,
	hkdfSync,
	randomBytes,
	type KeyObject
} from 'node:crypto';
import { SignJWT } from 'jose';
import { z } from 'zod';
import { env } from '$env/dynamic/private';
import { deriveKey } from '$lib/server/crypto';
import { readChoiceSetting } from '$lib/server/env/readSetting';
import { SETTINGS } from '$lib/server/env/settings';
import { OperatorFacingError } from '$lib/server/operatorFacingError';

/**
 * Alerts as notifications of the browser itself (#1734): where one may be sent, how it is encrypted
 * for that browser (RFC 8291) and how this server signs it (RFC 8292).
 *
 * - The address comes from the browser, so from the client: only an origin in
 *   `BP_ALERT_BROWSER_ORIGINS` is called, compared after the URL parser has read it, never as text.
 * - The push service carries the message and cannot read it: only the browser holds the key.
 */

type Env = Record<string, string | undefined>;

/** The one reader of the operator's switch. */
export const browserAlertsOn = (source: Env = env): boolean =>
	readChoiceSetting('BP_ALERT_BROWSER', source as NodeJS.ProcessEnv) === 'on';

export function assertAlertBrowserConfigured(): void {
	readChoiceSetting('BP_ALERT_BROWSER');
}

// ── Where ───────────────────────────────────────────────────────────────────────────────────────

/** `https://host`, or `https://*.host` for every name under it, `host` itself left out. */
const WILDCARD = /^https:\/\/\*(\.[a-z0-9-]+){2,}$/;
const ORIGIN = /^https?:\/\/[^/?#@*\s]+$/;

function readOrigins(source: Env): string[] | null {
	const written =
		source.BP_ALERT_BROWSER_ORIGINS?.trim() || SETTINGS.BP_ALERT_BROWSER_ORIGINS.default;
	const origins = written.split(',').map((entry) => {
		const typed = entry.trim().toLowerCase();
		if (WILDCARD.test(typed)) return typed;
		return ORIGIN.test(typed) && URL.canParse(typed) ? new URL(typed).origin : null;
	});
	return origins.every((origin) => origin !== null) ? origins : null;
}

/** Boot check: a list that cannot be read stops the start rather than opening less, or more. */
export function assertAlertBrowserOriginsConfigured(source: Env = process.env): void {
	if (readOrigins(source)) return;
	throw new OperatorFacingError(
		'BP_ALERT_BROWSER_ORIGINS must be a comma-separated list of origins, each a scheme, a host and ' +
			'an optional port with nothing after it, such as https://fcm.googleapis.com, or ' +
			'https://*.push.apple.com for every name under one.'
	);
}

/** No list that can be read allows nothing. */
function isAllowed({ protocol, port, hostname, origin }: URL): boolean {
	return (readOrigins(env) ?? []).some((allowed) =>
		allowed.startsWith('https://*')
			? protocol === 'https:' && port === '' && hostname.endsWith(allowed.slice('https://*'.length))
			: origin === allowed
	);
}

export interface BrowserTarget {
	service: 'browser';
	endpoint: string;
	/** The browser's public key, and the secret it shares with this server alone. */
	p256dh: string;
	auth: string;
}
export type SubscriptionRefusal =
	| { refused: 'address' }
	/** A push service the operator has not listed. */
	| { refused: 'origin'; origin: string };

const MAX_SUBSCRIPTION = 4000;
const bytes = (length: number) =>
	z.string().refine((text) => {
		const read = Buffer.from(text, 'base64url');
		return read.length === length && read.toString('base64url') === text;
	});
const subscriptionSchema = z.object({
	endpoint: z.string(),
	keys: z.object({ p256dh: bytes(65), auth: bytes(16) })
});

/** Reads what the browser's `PushSubscription` gives as JSON, and what is stored of it. */
export function parseSubscription(typed: string): { target: BrowserTarget } | SubscriptionRefusal {
	if (typed.length > MAX_SUBSCRIPTION) return { refused: 'address' };
	let json: unknown;
	try {
		json = JSON.parse(typed);
	} catch {
		return { refused: 'address' };
	}
	const read = subscriptionSchema.safeParse(json);
	if (!read.success || !URL.canParse(read.data.endpoint)) return { refused: 'address' };
	const { p256dh, auth } = read.data.keys;
	const url = new URL(read.data.endpoint);
	if (!/^https?:$/.test(url.protocol) || url.username || url.password || !isOnCurve(p256dh))
		return { refused: 'address' };
	if (!isAllowed(url)) return { refused: 'origin', origin: url.origin };
	return { target: { service: 'browser', endpoint: url.href, p256dh, auth } };
}

function isOnCurve(point: string): boolean {
	const probe = createECDH('prime256v1');
	probe.generateKeys();
	try {
		probe.computeSecret(Buffer.from(point, 'base64url'));
		return true;
	} catch {
		return false;
	}
}

// ── What ────────────────────────────────────────────────────────────────────────────────────────

const RECORD_SIZE = 4096;
/** What a push service has to accept (RFC 8291, section 4), less this format's own bytes. */
export const MAX_BROWSER_MESSAGE = RECORD_SIZE - 16 - 1 - 86;

const hkdf = (secret: Buffer, salt: Buffer, info: Buffer | string, length: number) =>
	Buffer.from(hkdfSync('sha256', secret, salt, info, length));

/**
 * One message for one browser: RFC 8291's keys, in RFC 8188's single `aes128gcm` record. The salt
 * and the key pair serve once; `fixed` is for the RFC's own example.
 */
export function encryptForBrowser(
	{ p256dh, auth }: Pick<BrowserTarget, 'endpoint' | 'p256dh' | 'auth'>,
	message: string,
	fixed?: { salt: Buffer; privateKey: Buffer }
): Buffer {
	const sender = createECDH('prime256v1');
	if (fixed) sender.setPrivateKey(fixed.privateKey);
	else sender.generateKeys();
	const salt = fixed?.salt ?? randomBytes(16);
	const from = sender.getPublicKey();
	const to = Buffer.from(p256dh, 'base64url');

	const shared = hkdf(
		sender.computeSecret(to),
		Buffer.from(auth, 'base64url'),
		Buffer.concat([Buffer.from('WebPush: info\0'), to, from]),
		32
	);
	const key = hkdf(shared, salt, 'Content-Encoding: aes128gcm\0', 16);
	const nonce = hkdf(shared, salt, 'Content-Encoding: nonce\0', 12);

	const size = Buffer.alloc(4);
	size.writeUInt32BE(RECORD_SIZE);
	const cipher = createCipheriv('aes-128-gcm', key, nonce);
	return Buffer.concat([
		salt,
		size,
		Buffer.from([from.length]),
		from,
		cipher.update(message, 'utf8'),
		// The mark of the last record, with no padding after it.
		cipher.update(Buffer.from([2])),
		cipher.final(),
		cipher.getAuthTag()
	]);
}

// ── Who signs ───────────────────────────────────────────────────────────────────────────────────

/** The order of P-256's group. */
const ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const TOKEN_LIFETIME_S = 12 * 3600;
/**
 * RFC 8292 asks for a contact and Apple refuses a token without one. The project's public page, so
 * that the push service is told neither this server's address nor anyone's e-mail.
 */
const CONTACT = 'https://github.com/NonoHM/budgetpilot';

let pair: { privateKey: KeyObject; publicKey: string } | undefined;

/**
 * The key pair a browser accepts messages from. Derived from the server's encryption key and not
 * stored: nothing to fill in, the same on every server of one database, and it changes only with the
 * key without which the stored subscriptions cannot be read either. 48 bytes reduced modulo the
 * order leave no measurable bias (FIPS 186-5, A.2.1).
 */
function signingPair() {
	if (pair) return pair;
	const drawn = BigInt(`0x${deriveKey('budgetpilot:alert-browser-key:v1', 48).toString('hex')}`);
	const d = Buffer.from(((drawn % (ORDER - 1n)) + 1n).toString(16).padStart(64, '0'), 'hex');
	const curve = createECDH('prime256v1');
	curve.setPrivateKey(d);
	const point = curve.getPublicKey();
	const privateKey = createPrivateKey({
		format: 'jwk',
		key: {
			kty: 'EC',
			crv: 'P-256',
			d: d.toString('base64url'),
			x: point.subarray(1, 33).toString('base64url'),
			y: point.subarray(33).toString('base64url')
		}
	});
	return (pair = { privateKey, publicKey: point.toString('base64url') });
}

/** What the browser is given when it subscribes. */
export const vapidPublicKey = (): string => signingPair().publicKey;

/** The `Authorization` header of a message to the push service at `audience`, an origin. */
export async function vapidAuthorization(audience: string, now = new Date()): Promise<string> {
	const { privateKey, publicKey } = signingPair();
	const token = await new SignJWT({ sub: CONTACT })
		.setProtectedHeader({ typ: 'JWT', alg: 'ES256' })
		.setAudience(audience)
		.setExpirationTime(Math.floor(now.getTime() / 1000) + TOKEN_LIFETIME_S)
		.sign(privateKey);
	return `vapid t=${token}, k=${publicKey}`;
}
