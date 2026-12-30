import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dragHandle } from './dragHandle';

let handle: HTMLButtonElement;
let seen: unknown[];
let detach: void | (() => void);

const fire = (target: EventTarget, type: string, x = 0, y = 0, extra: PointerEventInit = {}) =>
	target.dispatchEvent(
		new PointerEvent(type, {
			bubbles: true,
			cancelable: true,
			pointerId: 1,
			isPrimary: true,
			clientX: x,
			clientY: y,
			...extra
		})
	);

beforeEach(() => {
	handle = document.body.appendChild(document.createElement('button'));
	seen = [];
	detach = dragHandle({
		start: () => seen.push('start'),
		move: (dx, dy) => seen.push([dx, dy]),
		end: (cancelled) => seen.push(cancelled ? 'cancelled' : 'dropped')
	})(handle);
});
afterEach(() => {
	detach?.();
	handle.remove();
});

describe('dragHandle', () => {
	it('tells how far the pointer went, and stops at the release', () => {
		fire(handle, 'pointerdown', 10, 10);
		fire(window, 'pointermove', 10, 30);
		fire(window, 'pointerup', 10, 30);
		fire(window, 'pointermove', 10, 90);
		expect(seen).toEqual(['start', [0, 20], 'dropped']);
	});

	it('takes a press that hardly moves for a press', () => {
		fire(handle, 'pointerdown', 10, 10);
		fire(window, 'pointermove', 11, 12);
		fire(window, 'pointerup', 11, 12);
		expect(seen).toEqual([]);
	});

	// A finger that slides a few pixels on a link still sends its click.
	it.each([
		[true, 0],
		[false, 1]
	])('keeps a click after a short drag off the handle: %s', (takesClick, heard) => {
		detach?.();
		detach = dragHandle({ start: () => {}, move: () => {}, end: () => {}, takesClick })(handle);
		const clicked: unknown[] = [];
		handle.addEventListener('click', (event) => clicked.push(event));
		handle.style.cssText = 'position:fixed;left:0;top:0;width:100px;height:40px';
		fire(handle, 'pointerdown', 10, 10);
		fire(window, 'pointermove', 18, 10);
		fire(window, 'pointerup', 18, 10);
		handle.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
		expect(clicked).toHaveLength(heard);
	});

	it('listens to the main button and to the pointer that pressed', () => {
		fire(handle, 'pointerdown', 0, 0, { button: 2 });
		fire(window, 'pointermove', 0, 30);
		fire(handle, 'pointerdown', 0, 0);
		fire(window, 'pointermove', 0, 30, { pointerId: 2 });
		expect(seen).toEqual([]);
	});

	it.each([
		['Escape', () => dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))],
		['a gesture the browser takes', () => fire(window, 'pointercancel')],
		['the window losing the focus', () => dispatchEvent(new Event('blur'))],
		['the handle leaving the page', () => detach?.()]
	])('is cancelled by %s', (_name, cancel) => {
		fire(handle, 'pointerdown', 0, 0);
		fire(window, 'pointermove', 0, 30);
		cancel();
		fire(window, 'pointermove', 0, 60);
		expect(seen).toEqual(['start', [0, 30], 'cancelled']);
	});
});
