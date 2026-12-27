import { getContext, setContext } from 'svelte';

const KEY = Symbol('dialog-description');

type Register = (id: string) => () => void;

/** Called by the dialog: `register` adds an element's id to its description, and returns the undo. */
export function provideDialogDescription(register: Register): void {
	setContext(KEY, register);
}

/**
 * Called by content that states what a dialog is about: inside a dialog, a screen reader then hears
 * it on opening, as it hears the `description`. Outside one, it does nothing.
 */
export function describeDialogWith(id: string): void {
	const register = getContext<Register | undefined>(KEY);
	$effect(() => register?.(id));
}
