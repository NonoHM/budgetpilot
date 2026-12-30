import { describe, expect, it } from 'vitest';
import { actionHere, listParams } from './listAddress';

const url = new URL('http://localhost/admin?q=paul+m&role=USER&page=2&/deleteUser');

describe('the address of a list', () => {
	it('leaves out the action that was just posted', () => {
		expect(listParams(url).toString()).toBe('q=paul+m&role=USER&page=2');
	});

	it('posts an action back to the same rows, once', () => {
		expect(actionHere(url, 'resetPassword')).toBe('?q=paul+m&role=USER&page=2&/resetPassword');
	});
});
