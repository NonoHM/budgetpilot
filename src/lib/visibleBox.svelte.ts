/**
 * The part of the window the keyboard of a phone leaves in sight, while `active`. `visualViewport` is
 * the only signal: `dvh` and `fixed` keep measuring the whole window. Null where there is nothing to
 * read, and the caller keeps its own size.
 */
export function visibleBox(active: () => boolean): {
	readonly current: { top: number; height: number } | null;
} {
	let box = $state<{ top: number; height: number } | null>(null);
	$effect(() => {
		const viewport = active() ? window.visualViewport : null;
		if (!viewport) {
			box = null;
			return;
		}
		const update = () => {
			box = { top: viewport.offsetTop, height: viewport.height };
		};
		update();
		viewport.addEventListener('resize', update);
		viewport.addEventListener('scroll', update);
		return () => {
			viewport.removeEventListener('resize', update);
			viewport.removeEventListener('scroll', update);
		};
	});
	return {
		get current() {
			return box;
		}
	};
}
