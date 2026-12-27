import { globSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { requestEvent } from './requestEvent';

describe('requestEvent', () => {
	it('answers what a test left out, so a handler that starts using it still runs', async () => {
		const event = requestEvent({ locals: { user: null } });
		expect(event.setHeaders({ 'cache-control': 'no-store' })).toBeUndefined();
		expect(event.cookies.get('session')).toBeUndefined();
		expect(event.getClientAddress()).toBe('203.0.113.1');
		expect(event.url.pathname).toBe('/');
		expect(event.request.method).toBe('GET');
		expect(await event.parent()).toEqual({});
	});

	it('keeps what the test gives, and completes a partial cookie jar', () => {
		const setHeaders = vi.fn();
		const locals = { user: { id: 'member' } };
		const event = requestEvent({ cookies: { get: () => 'token' }, locals, setHeaders });
		event.setHeaders({ a: 'b' });
		expect(setHeaders).toHaveBeenCalledWith({ a: 'b' });
		// The same object: a handler that signs the member out writes to it.
		expect(event.locals).toBe(locals);
		expect(event.cookies.get('session')).toBe('token');
		expect(event.cookies.set('session', 'other', { path: '/' })).toBeUndefined();
	});

	it('gives the url and the request the same address, whichever one the test gives', () => {
		const url = new URL('http://localhost/transactions?page=2');
		expect(requestEvent({ url }).request.url).toBe(url.href);
		expect(requestEvent({ request: new Request(url) }).url.href).toBe(url.href);
	});

	it('refuses a network call', () => {
		expect(() => requestEvent().fetch('http://localhost/')).toThrow('no network');
	});
});

/**
 * The db-smoke suite is not part of the unit run, so an event written by hand there broke in CI only,
 * twice, when a handler started to use a member it lacked. An event is recognised by its keys: all of
 * them members of a request event, one of `MARKERS` among them. A literal with a spread is left out: what
 * it spreads is either a literal read on its own, or not an event (a seed whose `locals` is replaced).
 */
const MARKERS = ['cookies', 'locals', 'request', 'url'];

function handWrittenEvents(path: string, source: string): string[] {
	const members = new Set(Object.keys(requestEvent()));
	const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
	const found: string[] = [];
	const visit = (node: ts.Node): void => {
		if (ts.isObjectLiteralExpression(node)) {
			const names = node.properties.map((property) => property.name?.getText(file) ?? 'spread');
			const isEvent =
				names.every((name) => members.has(name)) && MARKERS.some((name) => names.includes(name));
			const { parent } = node;
			const isBuilt =
				ts.isCallExpression(parent) && parent.expression.getText(file) === 'requestEvent';
			if (isEvent && !isBuilt) {
				const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
				found.push(`${path}:${line + 1}`);
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(file);
	return found;
}

describe('the db-smoke specs build their events with requestEvent', () => {
	it.each([
		['an argument', 'load({ locals, url } as never)', 1],
		['a variable', 'const event = { request };', 1],
		['cookies alone', 'load({ cookies: browser.cookies } as never)', 1],
		['a url alone', 'load({ url } as never)', 1],
		['a seed with other locals', 'accept({ ...seed, locals: other.locals })', 0],
		['the shared builder', 'load(requestEvent({ locals, url }))', 0],
		['a seed that carries locals', 'return { userId, locals };', 0]
	])('reads %s', (_, source, count) => {
		expect(handWrittenEvents('x.ts', source)).toHaveLength(count);
	});

	it('finds none written by hand', () => {
		const paths = globSync('src/**/*.db-smoke.ts');
		const sources = paths.map((path) => [path, readFileSync(path, 'utf8')] as const);
		// Absolute figure beside the absence: the walk reads the files and meets the built events.
		expect(sources.filter(([, source]) => source.includes('requestEvent(')).length).toBeGreaterThan(
			40
		);
		expect(
			sources.flatMap(([path, source]) => handWrittenEvents(path, source)),
			'wrap each of these in requestEvent({ ... }) from $lib/testing/requestEvent'
		).toEqual([]);
	});
});
