import { redirect, type RequestEvent } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import { holds } from '$lib/domain/permissions';
import * as m from '$lib/paraglide/messages';
import { isApiRequest } from '$lib/server/api/gate';
import { signInUrl, type AuthUser } from '$lib/server/auth';
import { errorFields, log, requestErrorId } from '$lib/server/logging';
import { logRoleRefused } from '$lib/server/logging/authz';
import { ATTRIBUTE as A, EVENT as E } from '$lib/server/logging/names';
import { ACCESS, type Access } from './table';

/** The answer to what has no line: no such thing, or a route without this method. */
type Unlisted = 404 | 405;
/** What the code about to run needs. */
type Needed = Access[] | Unlisted;

/**
 * The action SvelteKit will run, read as it reads it (`runtime/server/page/actions.js`): the first
 * parameter of the address that starts with a slash.
 */
function actionName({ request }: RequestEvent): string {
	const names = [...new URL(request.url).searchParams.keys()];
	return names.find((name) => name.startsWith('/'))?.slice(1) ?? 'default';
}

function neededBy(event: RequestEvent, routeId: string): Needed {
	if (!Object.hasOwn(ACCESS, routeId)) return 404;
	const line = ACCESS[routeId];
	const method = event.request.method === 'HEAD' ? 'GET' : event.request.method;
	if ('view' in line) {
		// SvelteKit loads the data of a page for ANY method, and runs no action for it.
		if (event.isDataRequest || method === 'GET') return [line.view];
		// It answers any other by itself, with no code of the page.
		if (method !== 'POST') return [];
		if (!line.actions) return 405;
		const name = actionName(event);
		return Object.hasOwn(line.actions, name) ? [line.view, line.actions[name]] : 404;
	}
	// An endpoint has no data to ask for: SvelteKit's own 404.
	if (event.isDataRequest) return [];
	return Object.hasOwn(line, method) ? [line[method as keyof typeof line]!] : 405;
}

const allows = (user: AuthUser | null, access: Access): boolean =>
	access === 'anyone' ||
	(user !== null && (access === 'member' || access.every((permission) => holds(user, permission))));

/**
 * THE ONE CHECK OF WHO MAY DO WHAT (#2010), before any action, endpoint or data of a page
 * (`ASVS v5.0.0-8.2.1`, `v5.0.0-8.3.1`). The role was read with the session of this request.
 *
 * THE ONE EXCEPTION: a page refused to somebody signed in is still loaded, since only the page
 * can draw its refusal inside the application. Its answer is sent only if it is a 403.
 *
 * NOT ENOUGH ALONE for a write: the headers arrive first, and the body can follow minutes later. Each
 * change made for a permission judges the role again in its own transaction (`auth/administrators.ts`).
 */
export const handleAccess: Handle = async ({ event, resolve }) => {
	// The application has none, and nothing here could say what one needs.
	if (event.isRemoteRequest) return notListed(event, 404);
	if (isApiRequest(event)) return resolve(event);
	// No route: SvelteKit's own 404 page.
	if (event.route.id === null) return resolve(event);

	const needed = neededBy(event, event.route.id);
	if (typeof needed === 'number') return notListed(event, needed);
	const { user } = event.locals;
	if (needed.every((access) => allows(user, access))) return resolve(event);
	if (!user) redirect(303, signInUrl(event.url));

	if (isDrawn(event)) {
		// The page refuses by itself, and only SvelteKit can draw that inside the application. Whatever
		// else the page answers is thrown away.
		const drawn = await resolve(asView(event));
		if (drawn.status === 403) return drawn;
		await drawn.body?.cancel();
	}
	logRoleRefused(user.id);
	return refusal(event, 403, m.admin_error_forbidden());
};

/** Whether the answer is a page for a browser to show, and not something for a script to read. */
const isDrawn = ({ isDataRequest, request, route }: RequestEvent): boolean =>
	!isDataRequest &&
	'view' in ACCESS[route.id!] &&
	(request.method !== 'POST' || takesHtml(request));

const takesHtml = (request: Request) => !!request.headers.get('accept')?.includes('text/html');

/** The same page, only opened: the form it was sent never reaches an action. */
function asView(event: RequestEvent): RequestEvent {
	if (event.request.method !== 'POST') return event;
	const headers = new Headers(event.request.headers);
	headers.delete('content-type');
	headers.delete('content-length');
	// `request` is readonly in the types and a plain property at run time, as in `handleParaglide`.
	(event as { request: Request }).request = new Request(event.request.url, { headers });
	return event;
}

/** As SvelteKit logs and answers what does not exist. */
function notListed(event: RequestEvent, status: Unlisted): Response {
	const attributes = {
		[A.httpStatus]: status,
		[A.errorId]: requestErrorId() ?? crypto.randomUUID()
	};
	if (status === 404) log({ event: E.requestNotFound, attributes });
	else log({ event: E.requestFailed, attributes: { ...errorFields(new Error()), ...attributes } });
	if (status === 404) return refusal(event, 404, 'Not Found');
	const response = refusal(event, 405, 'Method Not Allowed');
	// RFC 9110 15.5.6 asks for it on a 405.
	response.headers.set('allow', allowedMethods(ACCESS[event.route.id!]).join(', '));
	return response;
}

const allowedMethods = (line: (typeof ACCESS)[string]) =>
	'view' in line
		? ['GET']
		: Object.keys(line).flatMap((method) => (method === 'GET' ? ['GET', 'HEAD'] : [method]));

/** In the shape the caller reads: a form of the app, the data of a page, or anything else. */
function refusal(event: RequestEvent, status: number, message: string): Response {
	if (event.isDataRequest) return Response.json({ message }, { status });
	if (event.request.method === 'POST' && !takesHtml(event.request))
		return Response.json({ type: 'error', error: { status, message } }, { status });
	return new Response(message, {
		status,
		headers: { 'content-type': 'text/plain; charset=utf-8' }
	});
}
