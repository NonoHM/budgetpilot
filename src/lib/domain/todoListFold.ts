import { browserCookie } from './browserCookie';

/**
 * Whether the dashboard's to-do list is folded to its heading (#1880). A cookie per browser, like the
 * navigation's groups, so the first paint is already right.
 */
export const TODO_LIST_COOKIE = 'bp-todo';

/** A value the browser sends is a claim: anything but `folded` is the open list. */
export function isTodoListFolded(raw: string | undefined): boolean {
	return raw === 'folded';
}

export function todoListCookie(folded: boolean, secure: boolean): string {
	return browserCookie(TODO_LIST_COOKIE, folded ? 'folded' : 'open', secure);
}
