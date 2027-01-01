// Shared focus-management helpers for modal-like overlays (Modal, BottomSheet).
// Extracted so the two components never drift apart on what counts as
// "focusable" or on how the Tab trap cycles — they carry aria-modal="true",
// so keyboard focus must never escape them while open.

const FOCUSABLE_SELECTOR =
	'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Visible focusable descendants of `container`, in DOM order. The offsetParent
// check drops display:none elements (e.g. the desktop-only half of a dual
// mobile/desktop DOM) that would otherwise receive focus invisibly.
export function getFocusable(container: HTMLElement | null): HTMLElement[] {
	if (!container) return [];
	return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
		(el) => el.offsetParent !== null
	);
}

// Focus the first focusable descendant, falling back to the container itself
// (both overlays render their panel with tabindex="-1" for exactly this case).
// A descendant marked `data-autofocus` goes before it: the first field of a form, or the button the
// dialog is open for, where the first in the DOM is the close control (#1523). What `last` holds comes
// after everything else.
export function focusFirst(container: HTMLElement | null, last?: HTMLElement | null): void {
	const focusable = getFocusable(container);
	if (focusable.length > 0) {
		(
			focusable.find((el) => el.hasAttribute('data-autofocus')) ??
			focusable.find((el) => !last?.contains(el)) ??
			focusable[0]
		).focus();
	} else {
		container?.focus();
	}
}

// Remembers the element focused before an overlay opened, and restores it on
// close. restore() is idempotent — safe to call from both the close branch and
// the destroy cleanup ({#if}-removal) without double-focusing.
export function createFocusRestore(): {
	save: () => void;
	restore: () => void;
	forget: () => void;
} {
	let previous: HTMLElement | null = null;
	return {
		save(): void {
			const active = document.activeElement as HTMLElement | null;
			// <body> means focus was already lost when the overlay opened (e.g. the
			// overlay was opened by a navigation, which resets focus) — restoring it
			// would only fight whoever re-establishes focus after close. Save nothing.
			previous = active === document.body ? null : active;
		},
		restore(): void {
			previous?.focus();
			previous = null;
		},
		/** The overlay led to another page: the focus follows it there. */
		forget(): void {
			previous = null;
		}
	};
}

// Tab trap: keep focus cycling first↔last inside `container`. Call from the
// container's keydown handler; non-Tab keys pass through untouched.
export function trapTabKey(event: KeyboardEvent, container: HTMLElement | null): void {
	if (event.key !== 'Tab') return;
	const focusable = getFocusable(container);
	if (focusable.length === 0) return;
	const first = focusable[0];
	const last = focusable[focusable.length - 1];
	if (event.shiftKey) {
		// Or from the container itself, which has the focus as it opens.
		if (document.activeElement === first || document.activeElement === container) {
			event.preventDefault();
			last.focus();
		}
	} else {
		if (document.activeElement === last) {
			event.preventDefault();
			first.focus();
		}
	}
}

/**
 * For a row about to leave its list. Call before it goes; call what it returns once it has.
 *
 * The pressed button leaves with its row, which drops the focus on <body> and restarts the next Tab
 * at the top of the page. It goes to the next row, else the one before, else the page content. A
 * member who has already moved elsewhere keeps their place.
 *
 * SvelteKit blurs whatever has the focus once it applies an action's result, so a caller that waits
 * for `update()` reads `document.activeElement` just before it and passes it as `held`.
 */
export function focusNeighbour(row: Element | null | undefined): (held?: Element | null) => void {
	const after: Element[] = [];
	const before: Element[] = [];
	for (let el = row?.nextElementSibling; el; el = el.nextElementSibling) after.push(el);
	for (let el = row?.previousElementSibling; el; el = el.previousElementSibling) before.push(el);

	return (held) => {
		const current = document.activeElement;
		const active = current && current !== document.body ? current : held;
		if (active?.isConnected && active !== document.body && !row?.contains(active)) {
			(active as HTMLElement).focus();
			return;
		}
		// A leaving row stays in the document, inert, for as long as it animates.
		const target = [row, ...after, ...before]
			.filter((el) => el instanceof HTMLElement && el.isConnected && !el.inert)
			.flatMap((el) => getFocusable(el as HTMLElement))[0];
		if (target) target.focus();
		else document.getElementById('main-content')?.focus({ preventScroll: true });
	};
}
