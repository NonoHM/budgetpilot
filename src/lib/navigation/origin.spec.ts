import { describe, expect, it } from 'vitest';
import { originOf, type HistoryStep } from './origin';
import { nameOf } from './places';

const step = (path: string | null, state: unknown = null): HistoryStep => ({
	key: `key ${path}`,
	sameDocument: false,
	url: path === null ? null : `https://budget.example${path}`,
	getState: () => state
});
/** The member stands on the last path. */
const from = (...paths: (string | null)[]) =>
	originOf(
		paths.map((path) => step(path)),
		paths.length - 1,
		nameOf
	);

describe('the screen that opened a page', () => {
	it('is the previous one, with its query, so its filters come back', () => {
		expect(from('/reports', '/transactions?q=rent', '/settings/pdf')).toMatchObject({
			key: 'key /transactions?q=rent',
			href: '/transactions?q=rent',
			pathname: '/transactions'
		});
	});

	it('steps over the changes of query of the page itself', () => {
		expect(from('/net-worth', '/settings/api', '/settings/api?x=1')?.href).toBe('/net-worth');
	});

	it('steps over the steps of an import, which are not a screen to go back to', () => {
		expect(from('/imports', '/import/columns', '/import')?.href).toBe('/imports');
		expect(from('/', '/imports/b1/columns', '/import')?.href).toBe('/');
	});

	it('is nobody for a page opened directly', () => {
		expect(from('/settings/pdf')).toBeNull();
	});

	it.each(['/login', '/login/verify-totp', '/register', '/nowhere', '/constructor', null])(
		'stops at %s, and never leads past it',
		(path) => {
			expect(from('/transactions', path, '/settings/pdf')).toBeNull();
		}
	);

	it('is nobody for an address typed over another screen, and is known again from there on', () => {
		const typed = [step('/reports'), step('/settings/pdf')];
		expect(originOf(typed, 1, nameOf, true)).toBeNull();
		const followed = [
			step('/reports'),
			{ ...step('/alerts'), sameDocument: true },
			{ ...step('/settings/alerts'), sameDocument: true }
		];
		expect(originOf(followed, 2, nameOf, true)?.href).toBe('/alerts');
	});

	it('ignores what comes after the current page', () => {
		const entries = ['/settings/pdf', '/reports'].map((path) => step(path));
		expect(originOf(entries, 0, nameOf)).toBeNull();
	});

	it('takes the name of the window left open on it', () => {
		const entries = [step('/transactions', { left: { name: 'export' } }), step('/settings/pdf')];
		expect(originOf(entries, 1, nameOf)?.left).toBe('export');
		// Any other state is not ours to read.
		for (const state of ['export', { left: null }, { left: { name: 3 } }]) {
			expect(originOf([step('/transactions', state), entries[1]], 1, nameOf)?.left).toBeNull();
		}
	});
});
