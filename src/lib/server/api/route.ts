import type { RequestHandler } from '@sveltejs/kit';
import type { z } from 'zod';
import type { ApiCaller } from '$lib/server/auth/accessTokens';
import { API_ROUTES, type ApiAnswer, type ApiQuery, type ApiRouteId } from './contract';
import { unauthorized } from './gate';
import { ApiRefusal, problem, serverError } from './problem';

/**
 * One API route (#1523): the query through its schema, the reader with the caller's own id, the
 * answer through its schema. Errors are answered here, because SvelteKit renders an uncaught one as
 * the HTML error page for a client that sends no `Accept: application/json`.
 */
export function apiRoute<Id extends ApiRouteId>(
	id: Id,
	read: (caller: ApiCaller, query: ApiQuery<Id>) => Promise<ApiAnswer<Id>>
): RequestHandler {
	const { query: querySchema, response } = API_ROUTES[id];
	return async ({ locals, url }) => {
		if (!locals.api) return unauthorized();

		const names = [...url.searchParams.keys()];
		const repeated = names.find((name, i) => names.indexOf(name) !== i);
		if (repeated !== undefined) return problem(400, `${repeated}: given twice.`);
		const query = querySchema.safeParse(Object.fromEntries(url.searchParams));
		if (!query.success) return problem(400, explain(query.error));

		try {
			const answer = await read(locals.api, query.data as ApiQuery<Id>);
			return Response.json(response.parse(answer));
		} catch (caught) {
			if (caught instanceof ApiRefusal) return problem(caught.status, caught.message);
			return serverError(caught);
		}
	};
}

/** The first problem, naming the parameter: `limit: Too big: expected number to be <=200`. */
function explain(error: z.ZodError): string {
	const [issue] = error.issues;
	return issue.path.length > 0 ? `${issue.path.join('.')}: ${issue.message}` : issue.message;
}
