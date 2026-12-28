import { createHmac, hkdfSync } from 'node:crypto';
import { readRateLimitSecret } from '$lib/server/auth/rateLimitSecret';
import { SETTINGS } from '$lib/server/env/settings';
import { OperatorFacingError } from '$lib/server/operatorFacingError';
import { alertChannels } from './channels';

/**
 * WHERE an alert may be sent (#1458). A member types an address, and an address a member types is
 * how a server gets turned against its own network, so nothing typed is ever requested as is:
 *
 * - its origin (scheme, host AND port) must be one the operator listed in `BP_ALERT_PUSH_ORIGINS`,
 *   so plain http and a private host are reachable only where the operator wrote them;
 * - its path must be the one its service uses, and the request is rebuilt from the parts read here.
 *
 * An https origin whose name starts answering with a private address fails its certificate check, so
 * the listed name needs no pinned address.
 */

type Env = NodeJS.ProcessEnv;

export type PushTarget =
	| { service: 'ntfy'; origin: string; topic: string; authorization: string | null }
	| { service: 'gotify'; origin: string; token: string }
	| { service: 'apprise'; origin: string; key: string };
export type PushService = PushTarget['service'];

const OFF = 'off';

/** The origins listed, or null when an entry is not exactly an origin. */
function readOrigins(env: Env): string[] | null {
	const written = env.BP_ALERT_PUSH_ORIGINS?.trim() || SETTINGS.BP_ALERT_PUSH_ORIGINS.default;
	if (written === OFF) return [];
	const origins = written.split(',').map((entry) => {
		const typed = entry.trim();
		if (!/^https?:\/\/[^/?#@*\s]+$/.test(typed) || !URL.canParse(typed)) return null;
		return new URL(typed).origin;
	});
	return origins.every((origin) => origin !== null) ? origins : null;
}

/** Boot check: a list that cannot be read stops the start rather than opening less, or more. */
export function assertAlertPushOriginsConfigured(env: Env = process.env): void {
	if (readOrigins(env)) return;
	throw new OperatorFacingError(
		'BP_ALERT_PUSH_ORIGINS must be « off » or a comma-separated list of origins, each a scheme, a ' +
			'host and an optional port with nothing after it, such as https://ntfy.sh,http://gotify:8080.'
	);
}

/** Empty when push is off, and when the list cannot be read. */
export const alertPushOrigins = (env: Env = process.env): string[] => readOrigins(env) ?? [];

/** Guessed from the name, the only thing a listed origin says about what answers there. */
const isNtfy = (origin: string) => new URL(origin).hostname.includes('ntfy');

/** Whether a listed origin may be this service, so the member has an address to give. */
export const hasServerFor = (service: PushService, env: Env = process.env): boolean =>
	alertPushOrigins(env).some(
		// The one address that is known to be ntfy and nothing else.
		(origin) => service === 'ntfy' || new URL(origin).hostname !== 'ntfy.sh'
	);

/** What a member can set up: a channel that is open, with a server listed for it. */
export const pushServices = (env: Env = process.env): PushService[] =>
	alertChannels(env).filter((service) => hasServerFor(service, env));

export type PushAddressRefusal =
	/** Not the address of a service known here. */
	| { refused: 'address' }
	/** A readable address, whose origin the operator has not listed. */
	| { refused: 'origin'; origin: string }
	/** Good, and through a channel the operator closed. */
	| { refused: 'channel'; service: PushService; origin: string };

const TOPIC = /^\/([-_A-Za-z0-9]{1,64})$/;
const APPRISE_PATH = /^\/notify\/([-_A-Za-z0-9]{1,128})\/?$/;
const TOKEN = /^[-_.A-Za-z0-9]{1,128}$/;
/** The header ntfy's `auth` parameter holds, in base64url. Sent as a header, so no log keeps it. */
const AUTHORIZATION = /^(Basic|Bearer) [-\w.~+/]+=*$/;
const MAX_ADDRESS = 2000;

export function parsePushAddress(
	typed: string,
	env: Env = process.env
): { target: PushTarget } | PushAddressRefusal {
	// The URL parser would shorten some long addresses, and what was typed is what is stored.
	if (typed.length > MAX_ADDRESS) return { refused: 'address' };
	const address = typed.trim();
	const written = address.includes('://') ? address : `https://${address}`;
	if (!address || !URL.canParse(written)) return { refused: 'address' };
	const url = new URL(written);
	if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.hash)
		return { refused: 'address' };
	if (!alertPushOrigins(env).includes(url.origin)) return { refused: 'origin', origin: url.origin };
	const target = readTarget(url);
	if (!target) return { refused: 'address' };
	const { service, origin } = target;
	return alertChannels(env).includes(service)
		? { target }
		: { refused: 'channel', service, origin };
}

function readTarget({ origin, pathname, searchParams }: URL): PushTarget | null {
	const query = [...searchParams];
	if (query.length === 0) {
		const key = APPRISE_PATH.exec(pathname)?.[1];
		if (key) return { service: 'apprise', origin, key };
	}
	if (query.length === 1 && pathname === '/message' && query[0][0] === 'token')
		return TOKEN.test(query[0][1]) ? { service: 'gotify', origin, token: query[0][1] } : null;
	const topic = TOPIC.exec(pathname)?.[1];
	if (!topic) return null;
	if (query.length === 0) return { service: 'ntfy', origin, topic, authorization: null };
	const [[name, value]] = query;
	const authorization = Buffer.from(value, 'base64url').toString('latin1');
	return query.length === 1 && name === 'auth' && AUTHORIZATION.test(authorization)
		? { service: 'ntfy', origin, topic, authorization }
		: null;
}

/**
 * An address ready to use, where a listed origin is an ntfy (told by its name). On ntfy whoever
 * knows a topic reads it, so the topic is 128 bits nobody else can work out. It is derived and not
 * drawn: following it means leaving for the ntfy app, and the page may be loaded again on return.
 * `seed` changes each time sending is turned on or off, so a topic once used is not proposed again.
 * `session` is the hash of the sign-in's own token: what one sign-in was shown is not proposed to
 * another, nor to the same one once it was given a new token.
 */
export function proposePushAddress(
	userId: string,
	seed: string | null,
	session: string,
	env: Env = process.env
): string | null {
	const ntfy = alertPushOrigins(env).find(isNtfy);
	if (!ntfy || !alertChannels(env).includes('ntfy')) return null;
	const key = hkdfSync(
		'sha256',
		Buffer.from(readRateLimitSecret(env), 'hex'),
		Buffer.alloc(0),
		'budgetpilot:alert-push-topic:v1',
		32
	);
	const topic = createHmac('sha256', Buffer.from(key))
		.update(JSON.stringify([userId, seed, session]))
		.digest('hex')
		.slice(0, 32);
	return `${ntfy}/budgetpilot-${topic}`;
}
