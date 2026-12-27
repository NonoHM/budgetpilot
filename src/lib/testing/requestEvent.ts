import type { Cookies, ServerLoadEvent } from '@sveltejs/kit';

// `any`: one event serves every route, whose own `params`, parent data and route id differ.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRouteEvent = ServerLoadEvent<any, any, any>;

type Given = Partial<Omit<AnyRouteEvent, 'cookies' | 'locals'>> & {
	cookies?: Partial<Cookies>;
	/** Looser than `App.Locals`: a test names the fields of the member its handler reads. */
	locals?: { user?: object | null };
};

const noCookies: Cookies = {
	get: () => undefined,
	getAll: () => [],
	set: () => {},
	delete: () => {},
	parse: () => {
		throw new Error('requestEvent: give `cookies.parse` to a test that needs it');
	},
	serialize: () => {
		throw new Error('requestEvent: give `cookies.serialize` to a test that needs it');
	}
};

/**
 * The event a spec hands to a route's `load`, action or endpoint, complete whatever the spec gives:
 * a handler that starts to use another member (`setHeaders`, twice) no longer fails, in specs that have
 * nothing to do with it, because that member is missing. The address is the same for every event, so a
 * spec of a rate-limited handler gives its own `getClientAddress`. `satisfies` makes a member SvelteKit adds a type error here, in one place.
 */
export function requestEvent(given: Given = {}): AnyRouteEvent {
	const url = given.url ?? new URL(given.request?.url ?? 'http://localhost/');
	const defaults = {
		url,
		request: new Request(url),
		getClientAddress: () => '203.0.113.1',
		params: {},
		platform: undefined,
		route: { id: null },
		setHeaders: () => {},
		fetch: () => {
			throw new Error('requestEvent: no network in a test');
		},
		isDataRequest: false,
		isSubRequest: false,
		isRemoteRequest: false,
		tracing: { enabled: false, root: undefined as never, current: undefined as never },
		parent: async () => ({}),
		depends: () => {},
		untrack: (read) => read()
	} satisfies Omit<AnyRouteEvent, 'cookies' | 'locals'>;
	return {
		...defaults,
		...given,
		cookies: { ...noCookies, ...given.cookies },
		locals: (given.locals ?? { user: null }) as App.Locals
	};
}
