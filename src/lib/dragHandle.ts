import type { Attachment } from 'svelte/attachments';

/** Under this many pixels a press is a press, not a drag. */
const THRESHOLD_PX = 4;

/**
 * A drag that ends where it began is also a click for the browser, on what was dragged. The next
 * press is another gesture, and a click from the keyboard (`detail` 0) is no part of this one.
 */
export function swallowClick() {
	const over = new AbortController();
	const options = { capture: true, signal: over.signal };
	window.addEventListener('pointerdown', () => over.abort(), options);
	window.addEventListener(
		'click',
		(click) => {
			if (click.detail === 0) return;
			over.abort();
			click.preventDefault();
			click.stopPropagation();
		},
		options
	);
}

/**
 * The gesture behind every « drag to reorder »: it reports how far the pointer has gone since the
 * press, and the screen decides what that means. Mouse, pen and finger alike. It is a shortcut only:
 * WCAG 2.2, 2.5.7 asks for the same move without dragging, so a screen using it also has buttons.
 *
 * The listeners sit on the window: reordering moves the handle in the page, which ends a pointer
 * capture. Escape, or a gesture the browser takes over, cancels.
 */
export function dragHandle({
	start,
	move,
	end,
	mouseOnly = false,
	takesClick = false
}: {
	start: () => void;
	move: (dx: number, dy: number, at: PointerEvent) => void;
	end: (cancelled: boolean) => void;
	/** For a surface as large as a card: a finger on it scrolls the page, and drags by a grip. */
	mouseOnly?: boolean;
	/** Any drag, however short, takes the place of what a click does on the handle. */
	takesClick?: boolean;
}): Attachment<HTMLElement> {
	return (node) => {
		let stop: (() => void) | undefined;

		function press(event: PointerEvent) {
			if (stop || !event.isPrimary || event.button !== 0) return;
			if (mouseOnly && event.pointerType === 'touch') return;
			// No text selection while dragging.
			event.preventDefault();
			const { pointerId, clientX, clientY } = event;
			let dragging = false;
			/** The pointer has been off the handle. */
			let strayed = false;
			const gesture = new AbortController();
			const { signal } = gesture;

			const finish = (cancelled: boolean) => {
				gesture.abort();
				stop = undefined;
				if (!dragging) return;
				if (cancelled || strayed || takesClick) swallowClick();
				end(cancelled);
			};
			stop = () => finish(true);

			window.addEventListener(
				'pointermove',
				(at) => {
					if (at.pointerId !== pointerId) return;
					const [dx, dy] = [at.clientX - clientX, at.clientY - clientY];
					if (!dragging) {
						if (Math.hypot(dx, dy) < THRESHOLD_PX) return;
						dragging = true;
						start();
					}
					const { left, right, top, bottom } = node.getBoundingClientRect();
					strayed ||=
						at.clientX < left || at.clientX > right || at.clientY < top || at.clientY > bottom;
					move(dx, dy, at);
				},
				{ signal }
			);
			window.addEventListener('pointerup', (at) => at.pointerId === pointerId && finish(false), {
				signal
			});
			window.addEventListener('pointercancel', (at) => at.pointerId === pointerId && finish(true), {
				signal
			});
			window.addEventListener('blur', () => finish(true), { signal });
			window.addEventListener(
				'keydown',
				(key) => {
					if (key.key !== 'Escape') return;
					key.preventDefault();
					key.stopPropagation();
					finish(true);
				},
				{ signal, capture: true }
			);
		}

		node.addEventListener('pointerdown', press);
		return () => {
			node.removeEventListener('pointerdown', press);
			stop?.();
		};
	};
}
