<script lang="ts">
	import type { Snippet } from 'svelte';
	import { pressable } from '$lib/press';
	import { pressDanger, pressNeutral, pressTransition, transitionHover } from '$lib/styles';

	// Shared icon-only button. The icon itself is always supplied by the
	// caller (Snippet) — this component only owns the container/behavior/style,
	// never a fixed icon set.
	//
	// `shape` covers the distinct visual conventions already established
	// across the app before this component existed, kept unchanged on
	// purpose (migrating implementation, not redesigning look):
	// - 'circle' (default): plain ghost icon button (edit/delete/close/...).
	// - 'box': bordered rounded-md box used by the "r" regex-mode toggles
	//   (rules, transactions desktop) — border-zinc-300/zinc-900 look.
	// - 'pill': bordered rounded-full box used by the ".*" regex-mode toggle
	//   (transactions mobile) — border-zinc-200/zinc-900 look.
	let {
		tone = 'neutral',
		shape = 'circle',
		label,
		pressed,
		type = 'button',
		onclick,
		disabled = false,
		softDisabled = false,
		'aria-describedby': ariaDescribedby,
		'aria-keyshortcuts': ariaKeyshortcuts,
		class: extraClass = '',
		title,
		children
	}: {
		tone?: 'neutral' | 'danger';
		shape?: 'circle' | 'box' | 'pill';
		label: string;
		pressed?: boolean;
		type?: 'button' | 'submit';
		onclick?: (event: MouseEvent) => void;
		disabled?: boolean;
		/**
		 * Neutralised but still reachable — `aria-disabled`, never the native `disabled`. Design 1q
		 * makes this law for EVERY neutralised control in the app, not only primary actions: a
		 * control that is switched off must still be focusable so it can state its own reason, and
		 * that reason is carried by `aria-describedby`. A natively `disabled` button is unreachable
		 * by keyboard and therefore mute, which is the shape CLAUDE.md already records four sightings
		 * of. Mirrors `Button.svelte`'s prop of the same name, including swallowing the click.
		 *
		 * The corollary, from 1q: a control whose neutralisation cannot be explained is not
		 * neutralised — it is removed, or it does not exist yet. So `softDisabled` without an
		 * `aria-describedby` is a half-applied rule.
		 */
		softDisabled?: boolean;
		'aria-describedby'?: string;
		'aria-keyshortcuts'?: string;
		class?: string;
		title?: string;
		children: Snippet;
	} = $props();

	// 44x44 minimum touch target everywhere (not just mobile) — see project
	// a11y conventions. Several pre-existing sites this component replaces
	// were under that size; migrating to IconButton brings them up to it.
	// `pressTransition` composes AFTER `transitionHover` so the pressed variant wins the cascade:
	// entry carries NO transition, exit keeps the 120 ms ease-out. That asymmetry is the finding of
	// Planche 5a, not a detail. The referential's 120 ms is written for hover, where the pointer
	// stays; applied symmetrically to a press it IS the defect, since a 90 ms tap shows almost
	// nothing. The 120 ms minimum display and the pointercancel path cannot be expressed in CSS and
	// live in `$lib/press.ts`, which is also where the three clauses are asserted.
	//
	// NO PROP FOR THE PRESSED STATE: it is internal. `pressed` above stays what it always was, the
	// toggle role's `aria-pressed` VALUE, and press.ts's third clause (no `aria-*` carries the
	// press) is what keeps the two from colliding.
	const base = `inline-flex min-h-11 min-w-11 items-center justify-center ${transitionHover} ${pressTransition} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40`;

	const shapeToneClasses = $derived.by(() => {
		if (shape === 'box') {
			// Mirrors the pre-existing "r" regex-toggle box exactly.
			return pressed
				? 'rounded-md border border-inverse bg-inverse font-mono text-xs font-semibold text-on-inverse'
				: 'rounded-md border border-zinc-300 bg-white font-mono text-xs font-semibold text-zinc-500 hover:bg-zinc-50';
		}
		if (shape === 'pill') {
			// Mirrors the pre-existing ".*" regex-toggle pill exactly.
			return pressed
				? 'rounded-full border border-inverse bg-inverse px-2.5 font-mono text-[11px] font-semibold text-on-inverse'
				: 'rounded-full border border-zinc-200 bg-white px-2.5 font-mono text-[11px] font-semibold text-zinc-500';
		}
		// shape === 'circle'
		if (pressed) {
			return 'rounded-full bg-inverse text-on-inverse hover:bg-inverse-hover';
		}
		if (tone === 'danger') {
			// NEUTRAL AT REST, rose only on hover, focus and press. This is brique 1's own clause
			// (« tone danger (poubelle) : neutre au repos, rose seulement au hover/focus ») and the
			// code was the deviation, not the referential.
			//
			// Planche 5e is what forced the correction and gives the stronger of its two arguments: a
			// permanent red is a danger tint where the user has done nothing wrong, and on the import
			// card it would be the THIRD red in one glance, 25 px from a « Doublons » counter in amber
			// and an « Invalides » counter in rose. Those two reds are DATA. A red bin beside them
			// weakens the one that informs in favour of the one that decorates.
			//
			// Six call sites move with this, all of them delete or remove controls in list rows, which
			// is exactly the family brique 1's « Remplace » section claims: rules, net-worth, imports,
			// categories, budgets, and the split part row.
			return 'rounded-full text-zinc-700 hover:bg-rose-50 hover:text-negative';
		}
		return 'rounded-full text-zinc-500 hover:bg-zinc-100 hover:text-zinc-700';
	});

	const ringClasses = $derived(
		tone === 'danger' ? 'focus-visible:ring-rose-500' : 'focus-visible:ring-zinc-400'
	);

	// The pressed pair, per tone. Brique 1's own hover pair moved onto the press in both cases, so
	// neither contrast ratio needs revalidating: zinc-100 under a zinc-900 glyph, and rose-50 under
	// `negative` at 4.65:1. The toggle shape keeps its own fill and takes no press pair: it is already
	// a filled black surface at rest, which zinc-100 would lighten rather than darken.
	const pressClasses = $derived(pressed ? '' : tone === 'danger' ? pressDanger : pressNeutral);
</script>

<button
	use:pressable
	{type}
	{disabled}
	aria-label={label}
	aria-pressed={pressed}
	aria-disabled={softDisabled ? 'true' : undefined}
	aria-describedby={ariaDescribedby}
	aria-keyshortcuts={ariaKeyshortcuts}
	{title}
	onclick={(event) => {
		if (softDisabled) {
			// Swallowed here rather than left to the caller, and `stopImmediatePropagation` because a
			// `type="submit"` inside a form would otherwise still submit: this is a real, focusable,
			// tabbable button, and only the activation is switched off.
			event.preventDefault();
			event.stopImmediatePropagation();
			return;
		}
		onclick?.(event);
	}}
	class="{base} {shapeToneClasses} {ringClasses} {pressClasses} {softDisabled
		? 'cursor-default text-zinc-400'
		: ''} {extraClass}"
>
	{@render children()}
</button>
