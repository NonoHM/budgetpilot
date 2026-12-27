import { MOTION } from './motion';

/** A boolean that goes back off by itself: an answer shown for a moment (« Saved », « Copied »). */
export function createFlash(holdMs: number = MOTION.confirmHoldMs) {
	let on = $state(false);
	let timer: ReturnType<typeof setTimeout> | undefined;

	function clear() {
		clearTimeout(timer);
		on = false;
	}

	return {
		get on() {
			return on;
		},
		show() {
			clearTimeout(timer);
			on = true;
			timer = setTimeout(clear, holdMs);
		},
		clear
	};
}
