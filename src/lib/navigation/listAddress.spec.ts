import { describe, expect, it } from 'vitest';
import { actionHere, listHref, listParams } from './listAddress';

const url = new URL('http://localhost/admin?q=paul+m&role=USER&page=2&/deleteUser');

describe('the address of a list', () => {
	it('leaves out the action that was just posted', () => {
		expect(listParams(url).toString()).toBe('q=paul+m&role=USER&page=2');
	});

	it('posts an action back to the same rows, once', () => {
		expect(actionHere(url, 'resetPassword')).toBe('?q=paul+m&role=USER&page=2&/resetPassword');
	});
});

describe('one more thing asked of a list', () => {
	const from = (search: string) => new URL(`http://localhost/imports${search}`);

	it('starts again at the first page, and drops what is emptied', () => {
		expect(listHref(from('?q=june&page=3'), { sort: 'file:asc' })).toBe(
			'/imports?q=june&sort=file%3Aasc'
		);
		expect(listHref(from('?q=june&sort=file:asc'), { sort: '' })).toBe('/imports?q=june');
		expect(listHref(from('?q=june'), { page: '2' })).toBe('/imports?q=june&page=2');
	});

	// « Import deleted » is said once: turning the page must not say it again.
	it('leaves out the news of the last action', () => {
		expect(listHref(from('?cancelled=1&q=june'), { page: '2' })).toBe('/imports?q=june&page=2');
	});
});
