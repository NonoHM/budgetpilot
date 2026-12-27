/**
 * Puts `text` in the clipboard, and says whether it is there.
 *
 * Browsers give no `navigator.clipboard` to a page served over plain http, which is how many homes
 * reach their instance, so the older command is tried next. It copies the selection, so it needs a
 * field holding the text: beside `near`, because a dialog that holds the focus would take it back
 * from a field outside it.
 */
export async function copyText(text: string, near: HTMLElement): Promise<boolean> {
	try {
		await navigator.clipboard.writeText(text);
		return true;
	} catch {
		const held = document.activeElement;
		const field = document.createElement('textarea');
		field.value = text;
		field.readOnly = true;
		field.className = 'sr-only';
		near.after(field);
		field.select();
		try {
			return document.execCommand('copy');
		} catch {
			return false;
		} finally {
			field.remove();
			if (held instanceof HTMLElement) held.focus();
		}
	}
}
