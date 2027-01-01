import { errorFields, log, requestErrorId } from '$lib/server/logging';
import { ATTRIBUTE as A, EVENT as E } from '$lib/server/logging/names';

/**
 * Every answer of the API that is not data (#1523), as `application/problem+json` (RFC 9457). In
 * English whatever the caller's language: it is read by whoever writes the script, and by the script.
 */
const TITLES = {
	400: 'Bad Request',
	401: 'Unauthorized',
	403: 'Forbidden',
	404: 'Not Found',
	405: 'Method Not Allowed',
	409: 'Conflict',
	413: 'Content Too Large',
	415: 'Unsupported Media Type',
	422: 'Unprocessable Content',
	429: 'Too Many Requests',
	500: 'Internal Server Error'
} as const;
export type ProblemStatus = keyof typeof TITLES;

export function problem(
	status: ProblemStatus,
	detail: string,
	headers: Record<string, string> = {}
): Response {
	return new Response(
		JSON.stringify({ type: 'about:blank', title: TITLES[status], status, detail }),
		{ status, headers: { 'content-type': 'application/problem+json', ...headers } }
	);
}

/** An unexpected failure, caught before it reaches SvelteKit: its cause goes to the log alone. */
export function logServerError(caught: unknown): void {
	log({
		event: E.requestFailed,
		attributes: {
			...errorFields(caught),
			[A.httpStatus]: 500,
			[A.errorId]: requestErrorId() ?? crypto.randomUUID()
		}
	});
}

export function serverError(caught: unknown): Response {
	logServerError(caught);
	return problem(500, 'The server could not answer. Its log says why.');
}

/** A request a route refuses, thrown by its reader and answered by `apiRoute`. */
export class ApiRefusal extends Error {
	constructor(
		readonly status: Exclude<ProblemStatus, 401 | 500>,
		detail: string,
		readonly headers: Record<string, string> = {}
	) {
		super(detail);
	}
}

/** The token was revoked, or ran out, between the gate and the write it was sent for (#1731). */
export class AccessTokenEnded extends Error {}
