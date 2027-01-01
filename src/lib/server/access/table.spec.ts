import { describe, expect, it } from 'vitest';
import { API_METHODS, API_ROUTES } from '$lib/server/api/contract';
import { INSTANCE_PERMISSIONS } from '$lib/domain/permissions';
import { ACCESS, isOpenRoute, type Access } from './table';

/**
 * The table against the code (#2010). The modules themselves are loaded, never their text: an action
 * that comes from a shared file or a spread is read like any other.
 */
const HANDLERS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD', 'QUERY', 'fallback'];

type Module = Record<string, unknown> & { actions?: Record<string, unknown> };
// `exhaustive` reads the folders that start with a dot too, such as `.well-known`.
const pages = Object.keys(
	import.meta.glob('/src/routes/**/+page{,@*}.{svelte,ts,js}', { exhaustive: true })
);
const pageServers = import.meta.glob<Module>('/src/routes/**/+page.server.{ts,js}', {
	exhaustive: true
});
const endpoints = import.meta.glob<Module>('/src/routes/**/+server.{ts,js}', { exhaustive: true });

/** The route SvelteKit makes of a file: groups such as `(app)` are no part of its name here. */
const routeOf = (path: string) => path.replace(/^\/src\/routes/, '').replace(/\/[^/]+$/, '') || '/';

/** `/budgets ?/create`, `/search GET`: every door of the application, as the code has them. */
async function doorsOnDisk(): Promise<string[]> {
	const doors = new Set(
		[...pages, ...Object.keys(pageServers)].map((path) => `${routeOf(path)} view`)
	);
	for (const [path, load] of Object.entries(pageServers))
		for (const name of Object.keys((await load()).actions ?? {}))
			doors.add(`${routeOf(path)} ?/${name}`);
	for (const [path, load] of Object.entries(endpoints)) {
		const module = await load();
		for (const method of HANDLERS.filter((each) => each in module))
			doors.add(`${routeOf(path)} ${method}`);
	}
	return [...doors].sort();
}

const isApi = (door: string) => door.startsWith('/api/');

const doorsInTable = Object.entries(ACCESS)
	.flatMap(([route, line]) =>
		Object.entries(line).flatMap(([door, access]) =>
			door === 'actions'
				? Object.keys(access as object).map((name) => `${route} ?/${name}`)
				: [`${route} ${door}`]
		)
	)
	.sort();

describe('the table of permissions', () => {
	it('has one line for each page, action and endpoint, and none for nothing', async () => {
		const onDisk = await doorsOnDisk();
		// Every page has a server file today, which would hide this list reading nothing.
		expect(pages).toContain('/src/routes/import/columns/+page.svelte');
		// Calibration: a spread action, one from a shared file, an endpoint.
		expect(onDisk).toEqual(
			expect.arrayContaining([
				'/transactions ?/linkTransferPairs',
				'/admin/pdf ?/save',
				'/import/columns view',
				'/logout POST'
			])
		);
		expect(doorsInTable).toEqual(onDisk.filter((door) => !isApi(door)));
	}, 60_000);

	it('leaves the API to its contract, which names every method', async () => {
		const inContract = Object.entries(API_ROUTES).flatMap(([route, operations]) =>
			API_METHODS.filter((method) => method in operations).map((method) => `${route} ${method}`)
		);
		expect((await doorsOnDisk()).filter(isApi)).toEqual(inContract.sort());
	}, 60_000);

	// The gate reads a route as one or the other, and refuses remote functions altogether.
	it('meets no route that is both a page and an endpoint, and no remote function', () => {
		const pageRoutes = new Set([...pages, ...Object.keys(pageServers)].map(routeOf));
		expect(Object.keys(endpoints).map(routeOf)).toHaveLength(Object.keys(endpoints).length);
		expect(
			Object.keys(endpoints)
				.map(routeOf)
				.filter((route) => pageRoutes.has(route))
		).toEqual([]);
		expect(Object.keys(import.meta.glob('/src/**/*.remote.{ts,js}', { exhaustive: true }))).toEqual(
			[]
		);
	});

	it('opens these routes to a visitor, and no other', () => {
		expect(Object.keys(ACCESS).filter(isOpenRoute)).toEqual([
			'/login',
			'/login/verify-totp',
			'/forgot-password',
			'/reset-password',
			'/register',
			'/register/confirm',
			'/logout',
			'/setup/origin-mismatch'
		]);
		for (const unknown of ['/nothing', 'constructor', '__proto__'])
			expect(isOpenRoute(unknown)).toBe(false);
	});

	// Its page already refuses a member today, which would hide the mistake until a role opens the page.
	it('asks for a permission of the instance on every action of its pages', () => {
		const instance = new Set<string>(INSTANCE_PERMISSIONS);
		const asks = (access: Access) =>
			typeof access !== 'string' && access.every((permission) => instance.has(permission));
		const without = Object.entries(ACCESS).flatMap(([route, line]) =>
			'view' in line && asks(line.view)
				? Object.entries(line.actions ?? {})
						.filter(([, access]) => !asks(access))
						.map(([name]) => `${route} ?/${name}`)
				: []
		);
		expect(without).toEqual([]);
	});

	// An action that needs no more than reading would let « View » change something in a household.
	it('asks more than reading of every action of a space, but the one that only reads', () => {
		const reading = Object.entries(ACCESS).flatMap(([route, line]) =>
			Object.entries('view' in line ? (line.actions ?? {}) : {})
				.filter(
					([, access]) =>
						typeof access !== 'string' && access.every((permission) => permission.endsWith(':read'))
				)
				.map(([name]) => `${route} ?/${name}`)
		);
		expect(reading).toEqual(['/receipts ?/propose']);
	});
});
