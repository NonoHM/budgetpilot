import type { RequestEvent, RequestHandler } from '@sveltejs/kit';
import type { z } from 'zod';
import type { ApiCaller } from '$lib/server/auth/accessTokens';
import { logAccessTokenRefused } from '$lib/server/logging/authn';
import { resolveClientAddress } from '$lib/server/net/clientAddress';
import {
	operationOf,
	type ApiAnswer,
	type ApiBody,
	type ApiMethod,
	type ApiQuery,
	type ApiRouteId,
	type RouteWith
} from './contract';
import { unauthorized } from './gate';
import { AccessTokenEnded, ApiRefusal, problem, serverError } from './problem';

/**
 * One method of one API route (#1523): the query through its schema, the handler with the caller's
 * own id, the answer through its schema. Errors are answered here, because SvelteKit renders an
 * uncaught one as the HTML error page for a client that sends no `Accept: application/json`.
 */
function handler(
	id: ApiRouteId,
	method: ApiMethod,
	run: (caller: ApiCaller, query: unknown, event: RequestEvent) => Promise<unknown>
): RequestHandler {
	const operation = operationOf(id, method);
	if (!operation) throw new Error(`${id} has no ${method}`);
	return async (event) => {
		const { locals, url } = event;
		if (!locals.api) return unauthorized();

		const names = [...url.searchParams.keys()];
		const repeated = names.find((name, i) => names.indexOf(name) !== i);
		if (repeated !== undefined) return problem(400, `${repeated}: given twice.`);
		const query = operation.query.safeParse(Object.fromEntries(url.searchParams));
		if (!query.success) return problem(400, explain(query.error));

		try {
			const answer = await run(locals.api, query.data, event);
			if (operation.file) return answer as Response;
			// Skipping the wait, a deletion is done and no longer only accepted (#1804).
			const done = operation.status === 202 && (answer as Deletion).data.deleted;
			return Response.json(operation.response!.parse(answer), {
				status: done ? 200 : operation.status
			});
		} catch (caught) {
			if (caught instanceof ApiRefusal) {
				return problem(caught.status, caught.message, caught.headers);
			}
			if (caught instanceof AccessTokenEnded) {
				const { userId, tokenId } = locals.api;
				logAccessTokenRefused(resolveClientAddress(event), {
					reason: 'revoked',
					userId,
					tokenId
				});
				return unauthorized(true);
			}
			return serverError(caught);
		}
	};
}

export function apiRoute<Id extends RouteWith<'GET'>>(
	id: Id,
	read: (caller: ApiCaller, query: ApiQuery<Id>, request: Request) => Promise<ApiAnswer<Id>>
): RequestHandler {
	return handler(id, 'GET', (caller, query, { request }) =>
		read(caller, query as ApiQuery<Id>, request)
	);
}

/** A route that answers with the file `[id]` names, and not with JSON (#1799). */
export function apiFile(
	id: RouteWith<'GET'>,
	read: (caller: ApiCaller, id: string) => Promise<Response>
): RequestHandler {
	return handler(id, 'GET', (caller, _, { params }) => read(caller, params.id ?? ''));
}

/** A route that writes (#1731): its body, through its schema, instead of a query. */
export function apiWrite<M extends 'POST' | 'PATCH', Id extends RouteWith<M>>(
	id: Id,
	method: M,
	write: (caller: ApiCaller, body: ApiBody<Id, M>, event: RequestEvent) => Promise<ApiAnswer<Id, M>>
): RequestHandler {
	const schema = operationOf(id, method)?.body;
	if (!schema) throw new Error(`${id} takes no body`);
	return handler(id, method, async (caller, _, event) => {
		const body = schema.safeParse(await readJson(event.request));
		if (!body.success) throw new ApiRefusal(400, explain(body.error));
		return write(caller, body.data as ApiBody<Id, M>, event);
	});
}

type Deletion = ApiAnswer<RouteWith<'DELETE'>, 'DELETE'>;

/** A route that deletes what `[id]` names (#1804), now or in a few days. It reads no body. */
export function apiDelete(
	id: RouteWith<'DELETE'>,
	ask: (
		caller: ApiCaller,
		query: ApiQuery<RouteWith<'DELETE'>, 'DELETE'>,
		event: RequestEvent
	) => Promise<unknown>
): RequestHandler {
	return handler(id, 'DELETE', (caller, query, event) =>
		ask(caller, query as ApiQuery<RouteWith<'DELETE'>, 'DELETE'>, event)
	);
}

/** A route that takes a file as its whole body (#1802). `read` is what reads it, or refuses it. */
export function apiUpload<Id extends RouteWith<'POST'>>(
	id: Id,
	take: (
		caller: ApiCaller,
		read: () => Promise<Uint8Array>,
		event: RequestEvent
	) => Promise<ApiAnswer<Id, 'POST'>>
): RequestHandler {
	const types = operationOf(id, 'POST')?.upload;
	if (!types) throw new Error(`${id} takes no file`);
	return handler(id, 'POST', (caller, _, event) => {
		if (!types.includes(mediaTypeOf(event.request) ?? '')) {
			throw new ApiRefusal(
				415,
				`Send the file as the body, with a Content-Type: ${types.join(', ')}.`
			);
		}
		return take(caller, async () => new Uint8Array(await event.request.arrayBuffer()), event);
	});
}

const mediaTypeOf = ({ headers }: Request) =>
	headers.get('content-type')?.split(';')[0].trim().toLowerCase();

/** The body, whose size `hooks.server.ts` has already bounded. */
async function readJson(request: Request): Promise<unknown> {
	if (mediaTypeOf(request) !== 'application/json') {
		throw new ApiRefusal(415, 'Send the body as `Content-Type: application/json`.');
	}
	try {
		// `fatal`: bytes that are not UTF-8 are refused, not replaced and stored.
		return JSON.parse(
			new TextDecoder('utf-8', { fatal: true }).decode(await request.arrayBuffer())
		);
	} catch {
		throw new ApiRefusal(400, 'The body is not valid JSON in UTF-8.');
	}
}

/** The first problem, naming the parameter: `limit: Too big: expected number to be <=200`. */
function explain(error: z.ZodError): string {
	const [issue] = error.issues;
	return issue.path.length > 0 ? `${issue.path.join('.')}: ${issue.message}` : issue.message;
}
