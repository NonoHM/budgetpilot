/**
 * Moves an element to the end of the page for as long as it is shown. For a dialog opened from
 * inside a panel or a sheet: a sticky or fixed ancestor holds everything it contains under the
 * page's own layers, whatever its z-index, and hears every key pressed in it.
 */
export function portal(node: HTMLElement) {
	// Moving an element takes the focus out of it, and a dialog has already placed it by now.
	const focused = document.activeElement;
	document.body.append(node);
	if (focused instanceof HTMLElement && node.contains(focused)) focused.focus();
	return { destroy: () => node.remove() };
}
