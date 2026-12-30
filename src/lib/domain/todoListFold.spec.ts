import { describe, expect, it } from 'vitest';
import { isTodoListFolded, todoListCookie } from './todoListFold';

describe('the cookie that folds the to-do list (#1880)', () => {
	it('folds for the listed value alone', () => {
		expect(isTodoListFolded('folded')).toBe(true);
		for (const raw of ['open', 'FOLDED', '1', '', undefined]) {
			expect(isTodoListFolded(raw)).toBe(false);
		}
	});

	it('writes both values', () => {
		expect(todoListCookie(true, true)).toMatch(/^bp-todo=folded; .*; secure$/);
		expect(todoListCookie(false, false)).toMatch(/^bp-todo=open; .*samesite=lax$/);
	});
});
