<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import { formatCents } from '$lib/money/display';
	import type { Denomination } from '$lib/domain/money';
	import { baseDenomination } from '$lib/money/baseDenomination';
	import { getLocale } from '$lib/paraglide/runtime';

	/**
	 * The list row's répartition indicator (design 1l–1o): « +N » other categories, or « ×N » parts
	 * when every part shares one category.
	 *
	 * IT IS ALWAYS RENDERED ON A SPLIT ROW, and the « ×N » form is why. Two parts in one category
	 * give N = 0, and a bare category name there would be strictly indistinguishable from an
	 * unsplit transaction — breaking the constraint the whole surface exists for, « une transaction
	 * répartie doit se reconnaître sans l'ouvrir », precisely for the user who has just filtered on
	 * répartition. The operator changes with the quantity: « + » counts categories, « × » counts
	 * parts, and reusing one symbol for two different things would be the real trap.
	 *
	 * NOT the shared Tooltip component, for the reason `TagChips` records at its own overflow badge:
	 * Tooltip wires an `aria-describedby` from the trigger to the bubble, which here would repeat
	 * the button's own `aria-label` word for word. The bubble is a purely visual, `aria-hidden` echo
	 * for sighted mouse and keyboard users; the label is what carries the parts to everyone else,
	 * which is why it lists them rather than promising a detail no assistive technology can reach.
	 */
	interface Props {
		/**
		 * Every allocation, in position order, with categories ALREADY resolved to display names by
		 * the caller — `categoryDisplayName`, which is what turns the stored `uncategorized` slug
		 * into « Non catégorisé ».
		 *
		 * The reason recorded here used to be that resolving the sentinel needed the page's own
		 * default-key map, so doing it in a leaf component would drag page state down. #162 deleted
		 * that map: the display name is now a pure function of the stored name and this component
		 * could call it itself. The convention stays a CALLER convention because three of the four
		 * call sites already localise before composing the row's own category text beside the badge,
		 * and a component that localised again would translate twice while the page beside it read
		 * as the authority.
		 *
		 * That stale WHY is not a footnote: `/upcoming-bills` was the one caller passing raw parts,
		 * and this sentence is what let it look exempt. Corrected in the change that fixed it.
		 */
		parts: Array<{ category: string; amountCents: number }>;
		/** Distinct categories OTHER than the dominant one. Zero selects the « ×N » form. */
		otherCategoryCount: number;
		/** Localised, and only used by the « ×N » sentence — « toutes en Alimentation ». */
		dominantCategory: string;
		/**
		 * Desktop only. A button with a bubble at 24 px; anywhere else an inert 22 px span.
		 *
		 * Interactivity and geometry travel together on purpose, and the design ties them the same
		 * way: at 390 the badge would be a 22 px target glued to a full-row target, two destinations
		 * under one thumb, so it is not a target at all — and the detail comes from opening the
		 * transaction, which is already the natural gesture there. A 22 px BUTTON would be under the
		 * 24 px floor; a 24 px span would cost height in the one place height is scarce.
		 */
		interactive?: boolean;
		/**
		 * EXACT (default) versus INHERITED — a property of what `parts` describes, not a visual
		 * variant. `/transactions` and the dashboard's recent list join a badge to the row's OWN
		 * transaction, so "cette transaction est répartie" is simply true. `/upcoming-bills` cannot
		 * do that for a projected occurrence: there is no transaction yet, only a recurring flow, and
		 * the one honest thing it can say is that the flow's MOST RECENT occurrence was split — which
		 * may or may not repeat next time. Saying "répartie" there would claim a precision the data
		 * does not have (see `toRowView` in `server/upcoming-bills/service.ts`). `inherited` swaps the
		 * accessible sentence to that weaker claim; the visible « +N »/« ×N » glyph is unchanged; it
		 * never claimed anything about a specific transaction to begin with.
		 */
		inherited?: boolean;
		/**
		 * The pair the parts are in: the parent row's own (#1451). Absent, the member's base, for a
		 * surface whose row does not carry one.
		 */
		denomination?: Denomination;
	}

	let {
		parts,
		otherCategoryCount,
		dominantCategory,
		interactive = false,
		inherited = false,
		denomination
	}: Props = $props();

	const unit = $derived(denomination ?? baseDenomination());

	const label = $derived(
		otherCategoryCount >= 1
			? m.splits_row_badge_others({ n: otherCategoryCount })
			: m.splits_row_badge_same({ n: parts.length })
	);

	/**
	 * Magnitudes, not signed amounts, and the design draws them that way: a part of an 80,00 €
	 * expense reads « 60,00 € », never « −60,00 € ». It is the editor's convention — everything in a
	 * répartition is expressed relative to the parent's sign, which is what lets one sentence work
	 * for an expense and an income (see domain/splitDraft.ts). A sign here would be the only place
	 * in the feature where the user has to read one to understand a magnitude.
	 */
	const detail = $derived(
		parts
			.map(
				(part) => `${part.category} ${formatCents(Math.abs(part.amountCents), getLocale(), unit)}`
			)
			.join(', ')
	);

	/**
	 * The full sentence: the bubble is aria-hidden, so the name is the only route to the parts.
	 *
	 * `inherited` collapses the same/others distinction on purpose: the ×N/+N nuance describes a
	 * REAL transaction's parts precisely, which is exactly the precision an inherited claim cannot
	 * offer for the occurrence being displayed. One weaker sentence, rather than two precisely wrong
	 * ones.
	 */
	const detailedName = $derived(
		inherited
			? m.splits_row_badge_inherited_detail({ detail })
			: otherCategoryCount >= 1
				? m.splits_row_badge_others_detail({ count: otherCategoryCount + 1, detail })
				: m.splits_row_badge_same_detail({
						count: parts.length,
						category: dominantCategory,
						detail
					})
	);

	/**
	 * The short sentence, for the inert badge. No per-part list: at 390 the detail is deliberately
	 * behind opening the transaction, and reading every part of every row would make the list
	 * unusable by ear long before it became useful.
	 */
	const shortName = $derived(
		inherited
			? m.splits_row_badge_inherited_short({ detail })
			: otherCategoryCount >= 1
				? m.splits_row_badge_others_short({ count: otherCategoryCount + 1 })
				: m.splits_row_badge_same_short({ count: parts.length, category: dominantCategory })
	);

	const tooltipHeading = $derived(
		inherited
			? m.splits_row_tooltip_heading_inherited()
			: m.splits_row_tooltip_heading({ count: parts.length })
	);

	let open = $state(false);
</script>

{#if interactive}
	<span class="relative inline-flex">
		<button
			type="button"
			class="inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-md border px-1 text-[11.5px] font-semibold tabular-nums focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none {open
				? 'border-inverse bg-inverse text-on-inverse'
				: 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900'}"
			aria-label={detailedName}
			onmouseenter={() => (open = true)}
			onmouseleave={() => (open = false)}
			onfocus={() => (open = true)}
			onblur={() => (open = false)}
			onkeydown={(event) => {
				if (event.key !== 'Escape' || !open) return;
				open = false;
				// The page may leave a mode on the same key.
				event.stopPropagation();
			}}
		>
			{label}
		</button>
		{#if open}
			<span
				aria-hidden="true"
				class="pointer-events-none absolute bottom-full left-1/2 z-20 mb-1.5 -translate-x-1/2 rounded-lg bg-inverse px-2.5 py-1.5 text-[11.5px] leading-relaxed whitespace-nowrap text-on-inverse"
			>
				<span class="block font-semibold">{tooltipHeading}</span>
				{#each parts as part, index (index)}
					<span class="block">
						{part.category}
						{formatCents(Math.abs(part.amountCents), getLocale(), unit)}
					</span>
				{/each}
			</span>
		{/if}
	</span>
{:else}
	<!-- The sentence travels WITH the badge rather than being owed by the caller. An optional
	     affordance stays at its first consumer — the header snippet took months and four wrong call
	     sites to prove it — and a badge announcing itself as "times two" is the exact fragmented
	     reading the design asks to replace. Nothing here can be used without its explanation.

	     A HIDDEN SPAN, NOT AN aria-label, AND THAT IS NOT AN INCONSISTENCY WITH THE BRANCH ABOVE.
	     `aria-label` is honoured on elements whose role takes a name; a bare `<span>` has no role,
	     so the attribute is not reliably exposed on this form and the sentence would simply be
	     missing. A sibling `sr-only` element is exposed everywhere. The interactive branch is a real
	     `<button>`, which does take a name, so there `aria-label` is both correct and cheaper than a
	     duplicated node. Two mechanisms for two kinds of element, not two answers to one question —
	     ruled 2026-08-08 and written here so it is not "unified" into one later. -->
	<span class="inline-flex shrink-0 items-center">
		<span
			aria-hidden="true"
			class="inline-flex h-[22px] min-w-[22px] shrink-0 items-center justify-center rounded-md border border-zinc-200 bg-white px-1 text-[11.5px] font-semibold text-zinc-700 tabular-nums"
		>
			{label}
		</span>
		<span class="sr-only">{shortName}</span>
	</span>
{/if}
