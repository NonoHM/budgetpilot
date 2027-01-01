import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ATTRIBUTE as A, EVENT as E } from '$lib/server/logging/names';

vi.hoisted(() => {
	process.env.RATE_LIMIT_HASH_SECRET ??= 'a1'.repeat(32);
});
const logged = vi.hoisted(() => [] as { event: string; attributes: Record<string, unknown> }[]);
vi.mock('$lib/server/logging', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/logging')>()),
	log: (event: (typeof logged)[number]) => logged.push(event)
}));
beforeEach(() => {
	logged.length = 0;
});

const { handleAccess } = await import('./gate');
const { ACCESS } = await import('./table');

const ADMIN = { id: 'admin-1', role: 'ADMIN' };
const MEMBER = { id: 'member-1', role: 'USER' };
type Somebody = typeof ADMIN | null;

const DOCUMENT = { accept: 'text/html,application/xhtml+xml,*/*;q=0.8' };
const ENHANCED = { accept: 'application/json', 'x-sveltekit-action': 'true' };

/** What a page does with somebody it refuses by itself, or with everybody. */
const pageAnswers = (status: number) =>
	vi.fn(async (_event: { request: Request }) => new Response('from the page', { status }));

async function ask(
	user: Somebody,
	routeId: string | null,
	{
		method = 'GET',
		search = '',
		headers = DOCUMENT as Record<string, string>,
		data = false,
		remote = false,
		page = pageAnswers(200)
	} = {}
) {
	const url = new URL(`http://localhost${routeId ?? '/nothing'}${search}`);
	const body = method === 'GET' || method === 'HEAD' ? undefined : new URLSearchParams({ a: '1' });
	const event = {
		url,
		route: { id: routeId },
		locals: { user },
		isDataRequest: data,
		isRemoteRequest: remote,
		request: new Request(url, { method, headers, body })
	};
	const response = await handleAccess({ event, resolve: page } as never);
	return { response, page };
}

const roleRefusals = () => logged.filter(({ event }) => event === E.authzFail);

describe('handleAccess', () => {
	it('lets an administrator through every line of the table, and a member through all but the instance', async () => {
		const refused: string[] = [];
		const open = async (user: Somebody, route: string, options: Parameters<typeof ask>[2]) => {
			const page = pageAnswers(200);
			const { response } = await ask(user, route, { ...options, page });
			if (response.status !== 200) refused.push(`${user?.role} ${route} ${options?.search ?? ''}`);
			else expect(page).toHaveBeenCalledOnce();
		};
		for (const user of [ADMIN, MEMBER])
			for (const [route, line] of Object.entries(ACCESS)) {
				if ('view' in line) {
					await open(user, route, {});
					for (const name of Object.keys(line.actions ?? {}))
						await open(user, route, {
							method: 'POST',
							search: name === 'default' ? '' : `?/${name}`,
							headers: ENHANCED
						});
				} else for (const method of Object.keys(line)) await open(user, route, { method });
			}
		// Every one under /admin, and nothing else: 4 pages and 12 actions.
		expect(refused.filter((each) => !each.startsWith('USER /admin'))).toEqual([]);
		expect(refused).toHaveLength(16);
	});

	describe('an action refused', () => {
		it('never reaches the page, and answers what a form of the app reads', async () => {
			const { response, page } = await ask(MEMBER, '/admin', {
				method: 'POST',
				search: '?/setRole',
				headers: ENHANCED
			});
			expect(page).not.toHaveBeenCalled();
			expect(response.status).toBe(403);
			expect(await response.json()).toEqual({
				type: 'error',
				error: { status: 403, message: expect.any(String) }
			});
			expect(roleRefusals()).toEqual([
				{
					event: E.authzFail,
					attributes: {
						[A.userPseudonym]: expect.any(String),
						[A.authzReason]: 'role_required'
					}
				}
			]);
		});

		// Without JavaScript the browser shows the answer: the page's own refusal, as a mere view.
		it('asks the page to draw the refusal, with the form left out', async () => {
			const { response, page } = await ask(MEMBER, '/admin', {
				method: 'POST',
				search: '?/setRole',
				page: pageAnswers(403)
			});
			const [{ request }] = page.mock.calls[0];
			expect([request.method, request.body, request.headers.get('content-type')]).toEqual([
				'GET',
				null,
				null
			]);
			expect([response.status, await response.text()]).toEqual([403, 'from the page']);
			// The page wrote its own line.
			expect(roleRefusals()).toEqual([]);
		});
	});

	// The guard the page forgot: what it drew never leaves the server.
	it('withholds a page that did not refuse by itself', async () => {
		const { response } = await ask(MEMBER, '/admin/pdf', { page: pageAnswers(200) });
		expect(response.status).toBe(403);
		expect(await response.text()).not.toContain('from the page');
		expect(roleRefusals()).toHaveLength(1);
	});

	it('refuses the data of a page before its code runs', async () => {
		const { response, page } = await ask(MEMBER, '/admin', { data: true });
		expect(page).not.toHaveBeenCalled();
		expect(response.status).toBe(403);
		expect(await response.json()).toEqual({ message: expect.any(String) });
	});

	it('sends a visitor to sign in, never to the page', async () => {
		const page = pageAnswers(200);
		await expect(ask(null, '/budgets', { page })).rejects.toMatchObject({
			status: 303,
			location: '/login?redirectTo=%2Fbudgets'
		});
		expect(page).not.toHaveBeenCalled();
		expect((await ask(null, '/login')).response.status).toBe(200);
	});

	describe('what has no line', () => {
		it.each([
			['a route', '/forgotten', {}, 404],
			['a route named like a property of every object', 'constructor', {}, 404],
			['an action', '/admin', { method: 'POST', search: '?/forgotten' }, 404],
			['such an action', '/admin', { method: 'POST', search: '?/constructor' }, 404],
			['the action without a name', '/admin', { method: 'POST' }, 404],
			['an action on a page with none', '/reports', { method: 'POST' }, 405],
			['a method of an endpoint', '/search', { method: 'POST' }, 405],
			['another', '/logout', { method: 'DELETE' }, 405],
			['a remote function', null, { remote: true }, 404]
		] as const)('%s is refused to an administrator too', async (_, route, options, status) => {
			for (const headers of [DOCUMENT, ENHANCED]) {
				const { response, page } = await ask(ADMIN, route, { ...options, headers });
				expect(page).not.toHaveBeenCalled();
				expect(response.status).toBe(status);
			}
			expect(roleRefusals()).toEqual([]);
		});
	});

	// SvelteKit runs the load of a data request whatever its method.
	it.each(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])(
		'judges the data of a page asked with %s',
		async (method) => {
			const { response, page } = await ask(MEMBER, '/admin', { data: true, method });
			expect(page).not.toHaveBeenCalled();
			expect(response.status).toBe(403);
		}
	);

	it('names the methods a route has when it refuses another', async () => {
		for (const [route, method, allowed] of [
			['/reports', 'POST', 'GET'],
			['/search', 'POST', 'GET, HEAD'],
			['/logout', 'GET', 'POST']
		] as const)
			expect((await ask(MEMBER, route, { method })).response.headers.get('allow')).toBe(allowed);
	});

	// The name SvelteKit runs is the first parameter that starts with a slash, whatever follows.
	it('judges the action SvelteKit would run', async () => {
		for (const [search, status] of [
			['?/haltInference&/nothing', 200],
			['?x=1&/haltInference=2', 200],
			['?%2FhaltInference', 200],
			['?/nothing&/haltInference', 404]
		] as const) {
			const { response } = await ask(ADMIN, '/admin/settings/[[category=adminSettings]]', {
				method: 'POST',
				search,
				headers: ENHANCED
			});
			expect(response.status, search).toBe(status);
		}
	});

	it('leaves to SvelteKit what runs no code of a page, and to the API its own door', async () => {
		for (const [route, options] of [
			[null, {}],
			['/budgets', { method: 'PUT' }],
			['/budgets', { method: 'OPTIONS' }],
			['/search', { data: true }],
			['/api/v1/accounts', {}]
		] as const)
			expect((await ask(MEMBER, route, options)).page, `${route}`).toHaveBeenCalledOnce();
		expect((await ask(MEMBER, '/search', { method: 'HEAD' })).page).toHaveBeenCalledOnce();
	});
});
