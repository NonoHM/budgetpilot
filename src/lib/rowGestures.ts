import type { Attachment } from 'svelte/attachments';
import { swallowClick } from '$lib/dragHandle';

/** As long as the phone's own long press, so that its menu never comes first. */
export const LONG_PRESS_MS = 500;
/** A finger is never quite still: past this it scrolls. */
const SLIP_PX = 10;

/**
 * On a row: a finger held down is a gesture of the list, so neither the text is selected nor the
 * link shown in the phone's preview. A mouse keeps both.
 */
export const heldRow = 'pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none]';

/**
 * The shortcuts to tick a row without entering the mode first (#1879), for a whole list: a row
 * carries `data-pick-row` with its id, and a part of it that ticks at once `data-pick-spot`.
 *
 * - finger: hold a row, or tap its spot (as in Outlook, Gmail and Copilot);
 * - mouse: Ctrl or ⌘ and click for one row, Shift and click up to that row (as in a file list).
 *
 * Shortcuts only: each screen keeps a button that enters the mode, for the keyboard and for whoever
 * cannot hold a press (WCAG 2.2, 2.5.1).
 */
export function rowGestures({
	enabled,
	pick
}: {
	enabled: () => boolean;
	pick: (id: string, upTo: boolean) => void;
}): Attachment<HTMLElement> {
	const rowOf = (event: Event) =>
		enabled()
			? (event.target as Element).closest<HTMLElement>('[data-pick-row]')?.dataset.pickRow
			: undefined;
	const modified = (event: MouseEvent) => event.ctrlKey || event.metaKey || event.shiftKey;

	return (node) => {
		const life = new AbortController();
		const { signal } = life;
		let press: { id: string; x: number; y: number; timer: number; done: boolean } | undefined;

		const release = () => {
			clearTimeout(press?.timer);
			press = undefined;
		};
		const hold = () => {
			if (!press || press.done) return;
			clearTimeout(press.timer);
			press.done = true;
			// The finger comes up on what the press has changed.
			swallowClick();
			navigator.vibrate?.(10);
			pick(press.id, false);
		};

		node.addEventListener(
			'pointerdown',
			(event) => {
				release();
				const id = rowOf(event);
				if (!id || event.pointerType === 'mouse' || !event.isPrimary || event.button !== 0) return;
				if ((event.target as Element).closest('button')) return;
				const { clientX: x, clientY: y } = event;
				press = { id, x, y, timer: window.setTimeout(hold, LONG_PRESS_MS), done: false };
			},
			{ signal }
		);
		// On the window: the row held is drawn again as soon as it is ticked.
		window.addEventListener(
			'pointermove',
			(event) => {
				if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > SLIP_PX)
					release();
			},
			{ signal }
		);
		for (const end of ['pointerup', 'pointercancel'] as const)
			window.addEventListener(end, release, { signal });
		// Android announces its own long press here, a little before or after ours.
		window.addEventListener(
			'contextmenu',
			(event) => {
				if (!press) return;
				event.preventDefault();
				hold();
			},
			{ signal }
		);

		// Shift and click would select the text in between, and Ctrl a cell in Firefox.
		node.addEventListener(
			'mousedown',
			(event) => modified(event) && rowOf(event) && event.preventDefault(),
			{ signal }
		);
		node.addEventListener(
			'click',
			(event) => {
				const target = event.target as Element;
				const id = rowOf(event);
				// From the keyboard (`detail` 0) a box ticks and a link opens, as anywhere.
				if (!id || event.detail === 0) return;
				if (!modified(event) && !target.closest('[data-pick-spot]')) return;
				event.preventDefault();
				event.stopPropagation();
				pick(id, event.shiftKey);
			},
			{ signal, capture: true }
		);

		return () => {
			release();
			life.abort();
		};
	};
}
