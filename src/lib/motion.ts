import { cubicIn, cubicOut } from 'svelte/easing';
import { slide, type TransitionConfig } from 'svelte/transition';

// Shared transition timings — component referential V2's final brick (motion
// harmonization across Dropdown/Tooltip/Modal/AlertBanner). Entrance always
// uses ease-out (cubicOut: starts fast, slows down), exit always uses ease-in
// (cubicIn: starts slow, accelerates) — never the reverse, never a bounce.
// Skeleton's pulse and Spinner's rotation keep their own vague-1 durations
// (1.6s / 0.8-0.9s) and are intentionally not part of this token set.
export const MOTION = {
	popoverInMs: 160,
	popoverOutMs: 120,
	overlayInMs: 250,
	overlayOutMs: 200,
	/** One digit of an amount that changed, and the gap before the next (`RollingAmount`). */
	digitMs: 360,
	digitStaggerMs: 30,
	/** The selected pill travelling to the tab just pressed (`slidePill`). */
	pillMs: 250,
	/** A row that has been dealt with: it fades, then its place closes, overlapping by 40 ms. */
	rowLeaveMs: 260,
	rowFadeMs: 120,
	rowCloseMs: 180,
	/** A chart going from one period to another (`redrawn`): long enough to follow the shape. */
	redrawMs: 800,
	/** The content of a page just navigated to (`fadeInPage`). */
	pageFadeMs: 120,
	/** How long « Saved » or « Copied » stays before the control reads as before (`createFlash`). */
	confirmHoldMs: 1500
} as const;

export const easeIn = cubicIn;
export const easeOut = cubicOut;
/** `easeOut`, sharper: for what arrives or settles. `--ease-settle` in `layout.css` is the same. */
export const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';
/** For what is already on screen and moves from one place to another. */
export const EASE_IN_OUT = 'cubic-bezier(0.77, 0, 0.175, 1)';

export function prefersReducedMotion(): boolean {
	return (
		typeof window !== 'undefined' &&
		typeof window.matchMedia === 'function' &&
		window.matchMedia('(prefers-reduced-motion: reduce)').matches
	);
}

// Collapses a transition duration to 0 under prefers-reduced-motion: reduce
// (instant state change), rather than merely slowing it down.
export function motionDuration(ms: number): number {
	return prefersReducedMotion() ? 0 : ms;
}

/**
 * Svelte transition for a row the member has just dealt with: `out:rowLeave`. Play it after the
 * server accepted, never before. A row directly in an `{#each}` also goes when a filter or another
 * tab took it away: `dealtWith` says which, and without it the row goes at once.
 */
export function rowLeave(
	node: HTMLElement,
	{ dealtWith = true }: { dealtWith?: boolean } = {}
): TransitionConfig {
	if (!dealtWith) return { duration: 0 };
	// A table row takes its height from its cells, so it can only fade.
	if (node.tagName === 'TR') {
		return { duration: motionDuration(MOTION.rowFadeMs), css: (t) => `opacity: ${t}` };
	}
	const close = slide(node, { duration: MOTION.rowCloseMs });
	const parent = node.parentElement ? getComputedStyle(node.parentElement) : null;
	const gap = parent?.display.includes('flex') ? parseFloat(parent.rowGap) || 0 : 0;
	const margin = parseFloat(getComputedStyle(node).marginBottom) || 0;
	return {
		duration: motionDuration(MOTION.rowLeaveMs),
		css: (_, u) => {
			const elapsed = u * MOTION.rowLeaveMs;
			const faded = Math.min(1, elapsed / MOTION.rowFadeMs);
			const startsAt = MOTION.rowLeaveMs - MOTION.rowCloseMs;
			const closed = easeOut(Math.max(0, (elapsed - startsAt) / MOTION.rowCloseMs));
			const left = 1 - closed;
			return `${close.css!(left, closed)};opacity: ${1 - faded};margin-bottom: ${left * margin - closed * gap}px`;
		}
	};
}

/** Resolves once a leaving row has gone, for what would otherwise cut its transition short. */
export function rowHasLeft(): Promise<void> {
	return new Promise((done) => setTimeout(done, motionDuration(MOTION.rowLeaveMs)));
}

/**
 * Opacity only: a transform would become the containing block of the page's `fixed` children (the
 * mobile action bars, the sheets) and move them for as long as it runs.
 */
export function fadeInPage(node: HTMLElement): void {
	// Mid-fade the page is its own stacking context, which would put an open sheet under the tab bar.
	if (prefersReducedMotion() || node.querySelector('[role="dialog"]')) return;
	node.animate([{ opacity: 0.3 }, { opacity: 1 }], {
		duration: MOTION.pageFadeMs,
		easing: 'ease-out'
	});
}

const lastPill = new WeakMap<Element, { left: number; width: number }>();

/**
 * Attachment for the pill drawn inside the selected `role="tab"`: it arrives from the tab selected
 * before it. For a track of joined tabs, not for separate chips. A keyboard choice does not slide.
 * The tab's label takes the same duration and curve, so it never turns white before the pill is under it.
 */
export function slidePill(pill: HTMLElement): void {
	const tab = pill.closest<HTMLElement>('[role="tab"]');
	const track = tab?.closest('[role="tablist"]');
	if (!tab || !track) return;
	const from = lastPill.get(track);
	lastPill.set(track, { left: tab.offsetLeft, width: tab.offsetWidth });
	// Nothing to travel from, or a track hidden at this width.
	if (!from?.width || !tab.offsetWidth || prefersReducedMotion()) return;
	if (track.querySelector(':focus-visible')) return;
	pill.animate(
		[
			{ left: `${from.left - tab.offsetLeft}px`, width: `${from.width}px` },
			{ left: '0px', width: `${tab.offsetWidth}px` }
		],
		{ duration: MOTION.pillMs, easing: EASE_IN_OUT }
	);
}
