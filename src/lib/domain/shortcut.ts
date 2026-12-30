type Press = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'repeat'>;

/** Ctrl and a letter, or Command and the letter on a Mac, where Ctrl moves the caret in a field. */
export function isShortcut(event: Press, letter: string, mac: boolean): boolean {
	return (
		event.key.toLowerCase() === letter &&
		event.ctrlKey === !mac &&
		event.metaKey === mac &&
		!event.shiftKey &&
		!event.altKey &&
		!event.repeat
	);
}

/** Only the browser knows its keyboard, so the server renders the common case. */
export function onMac(): boolean {
	return typeof navigator !== 'undefined' && /mac/i.test(navigator.platform);
}

/** The keys as the reader's keyboard names them. */
export const shortcutLabel = (letter: string, mac: boolean): string =>
	mac ? `⌘${letter}` : `Ctrl+${letter}`;
