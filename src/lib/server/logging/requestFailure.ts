import { errorFields, log, requestErrorId } from '$lib/server/logging';
import { ATTRIBUTE as A, EVENT as E } from '$lib/server/logging/names';

/**
 * The line for an error nobody foresaw and that is handled where it is caught, so it never reaches
 * `handleError`, which writes the same line for the others. Class and code only (#816). Outside a
 * request it carries an id of its own.
 */
export function logRequestFailure(caught: unknown): void {
	log({
		event: E.requestFailed,
		attributes: {
			...errorFields(caught),
			[A.httpStatus]: 500,
			[A.errorId]: requestErrorId() ?? crypto.randomUUID()
		}
	});
}
