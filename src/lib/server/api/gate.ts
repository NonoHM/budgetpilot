import type { RequestEvent } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import { apiTakesChanges, assistantsAllowed, isApiOn } from '$lib/server/auth/accessTokenPolicy';
import { ASSISTANT_CLIENT } from '$lib/domain/accessTokens';
import {
	verifyAccessToken,
	type AccessTokenVerdict,
	type ApiCaller
} from '$lib/server/auth/accessTokens';
import { readIntegerSetting } from '$lib/server/env/readSetting';
import { log, requestErrorId } from '$lib/server/logging';
import {
	logAccessTokenRefused,
	logAccessTokenUsed,
	logWorkRateLimited
} from '$lib/server/logging/authn';
import { logApiRefused, logScopeRefused } from '$lib/server/logging/authz';
import { ATTRIBUTE as A, EVENT as E } from '$lib/server/logging/names';
import { resolveClientAddress } from '$lib/server/net/clientAddress';
import { API_METHODS, isApiRouteId, operationOf, scopesOf } from './contract';
import { heldUntilRead } from './heldBody';
import { problem, serverError } from './problem';
import { createApiRateLimiter, createRunningLimiter } from './rateLimit';

/**
 * THE ONE DOOR OF THE API (#1523). Every request under `/api/` is answered here or carries
 * `locals.api`, the member its token stands for; a handler with no `locals.api` answers 401 by
 * itself (`apiRoute`), so a route that somehow missed this door still gives nothing.
 *
 * The token comes from `Authorization: Bearer` alone. The session cookie is never read, so there is
 * no ambient credential for another site to use, and a token in the URL is never looked at: a URL
 * ends up in histories and proxy logs (`ASVS v5.0.0-14.2.1`, RFC 9700 section 4.3.2).
 *
 * WHAT NEVER REACHES IT, because SvelteKit answers first: a POST, PUT, PATCH or DELETE
 * with no Origin and a form's content type, or none (403), a
 * trailing slash (308), and a path that does not decode (400). None of them carries data.
 */

const takeRequest = createApiRateLimiter();
const enter = createRunningLimiter();

/** By the matched route, which is what will run, and by the path, for the ones matching none. */
export function isApiRequest(event: Pick<RequestEvent, 'route' | 'url'>): boolean {
	return `${event.route.id ?? event.url.pathname}/`.startsWith('/api/');
}

/** Whether a request brings a file as its body, which is larger than any other the API takes (#1802). */
export const isApiUpload = ({ route, request }: Pick<RequestEvent, 'route' | 'request'>): boolean =>
	isApiRouteId(route.id) && operationOf(route.id, request.method)?.upload !== undefined;

/** Whether BudgetPilot's own MCP server asks (#1636), by the name it gives. */
export const isAssistant = ({ headers }: Request): boolean =>
	headers.get('user-agent')?.startsWith(`${ASSISTANT_CLIENT}/`) ?? false;

/** RFC 6750 section 3.1: no error code when no token was sent. */
export function unauthorized(invalidToken = false): Response {
	return problem(
		401,
		invalidToken
			? 'The access token is not valid: unknown, expired or revoked. Create one in Settings, API access.'
			: 'Send an access token: `Authorization: Bearer bp_pat_…`. Create one in Settings, API access.',
		{
			'www-authenticate': `Bearer realm="BudgetPilot"${invalidToken ? ', error="invalid_token"' : ''}`
		}
	);
}

function tooMany(userId: string, reason: string, seconds: number): Response {
	logWorkRateLimited('API', { counter: 'subject' }, userId);
	return problem(429, `${reason} Try again in ${seconds} s.`, { 'retry-after': String(seconds) });
}

export const handleApi: Handle = async ({ event, resolve }) => {
	if (!isApiRequest(event)) return resolve(event);
	if (!isApiOn()) {
		logApiRefused('api_off');
		return problem(404, 'The API is turned off on this server.'); // authz-exempt: the whole API, whoever asks
	}
	const assistant = isAssistant(event.request);
	if (assistant && !assistantsAllowed()) {
		logApiRefused('assistants_off');
		return problem(403, 'AI assistants are turned off on this server.'); // authz-exempt: the whole instance, whoever asks
	}

	const header = event.request.headers.get('authorization');
	const presented = header === null ? null : /^Bearer +([^\s]+)$/i.exec(header);
	if (!presented) return unauthorized();

	const ip = resolveClientAddress(event);
	let verdict: AccessTokenVerdict;
	try {
		verdict = await verifyAccessToken(presented[1]);
	} catch (caught) {
		return serverError(caught);
	}
	if (!verdict.ok) {
		logAccessTokenRefused(ip, verdict);
		return unauthorized(true);
	}
	const caller: ApiCaller = { ...verdict.token, client: assistant ? 'assistant' : 'other' };
	if (verdict.useRecorded) logAccessTokenUsed(ip, caller);

	const wait = takeRequest(caller.userId, readIntegerSetting('BP_API_RATE_LIMIT_PER_MINUTE'));
	if (wait !== null) return tooMany(caller.userId, 'Too many requests.', wait);

	const routeId = event.route.id;
	if (!isApiRouteId(routeId)) {
		log({
			event: E.requestNotFound,
			attributes: { [A.httpStatus]: 404, [A.errorId]: requestErrorId() ?? crypto.randomUUID() }
		});
		return problem(404, 'No such API route.'); // authz-exempt: a path no route matches, not a refused object reference
	}
	const { method } = event.request;
	const operation = operationOf(routeId, method === 'HEAD' ? 'GET' : method);
	if (!operation) {
		const allow = API_METHODS.filter((each) => operationOf(routeId, each))
			.join(', ')
			.replace('GET', 'GET, HEAD');
		return problem(405, `This route takes ${allow}.`, { allow });
	}
	// By the method, so a route added later is held to it without naming it here.
	if (method !== 'GET' && method !== 'HEAD' && !apiTakesChanges({ assistant })) {
		const onlyAssistants = apiTakesChanges();
		logApiRefused(onlyAssistants ? 'assistants_read_only' : 'api_read_only', caller);
		const reader = onlyAssistants ? 'AI assistants' : 'the API';
		return problem(403, `This server only lets ${reader} read: changes are turned off.`); // authz-exempt: the whole instance, whoever asks
	}
	const needed = scopesOf(operation);
	const missing = needed.filter((scope) => !caller.scopes.includes(scope));
	if (missing.length > 0) {
		logScopeRefused(caller);
		return problem(
			403,
			`The access token cannot do this: it was created without ${missing.join(' and ')}.`,
			{
				'www-authenticate': `Bearer realm="BudgetPilot", error="insufficient_scope", scope="${needed.join(' ')}"`
			}
		);
	}

	const leave = enter(caller.userId, readIntegerSetting('BP_API_CONCURRENT_REQUESTS'));
	if (!leave) return tooMany(caller.userId, 'Too many requests at once.', 1);
	let response: Response;
	try {
		event.locals.api = caller;
		response = await resolve(event);
	} catch (caught) {
		leave();
		throw caught;
	}
	if (operation.file) return heldUntilRead(response, leave);
	leave();
	return response;
};
