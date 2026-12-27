<script lang="ts">
	import { formatCents } from '$lib/domain/budget';
	import { getLocale } from '$lib/paraglide/runtime';
	import { baseDenomination } from '$lib/money/baseDenomination';
	import { textEms, widestEms } from '$lib/domain/textFit';
	import RollingAmount from './RollingAmount.svelte';

	/**
	 * The one ink card of a screen: the figure that answers its question, large, then the figures it
	 * is made of. Dark in both themes. Every amount is a total in the member's base.
	 */
	let {
		lead,
		figures,
		busy = false
	}: {
		lead: { label: string; cents: number };
		figures: { label: string; cents: number; tone: 'in' | 'out' }[];
		/** The next figures are loading: these stay readable, dimmed. */
		busy?: boolean;
	} = $props();

	const format = (cents: number) => formatCents(cents, getLocale(), baseDenomination());
	const leadText = $derived(format(lead.cents));
	// Past eleven characters the large size no longer fits a 390 px screen.
	const long = $derived(leadText.length > 11);
	// What each size may take of the card once padding and gaps are out, so the largest amounts
	// shrink together instead of leaving it (#1744).
	const leadEms = $derived(widestEms([leadText]));
	const figuresEms = $derived(
		figures.reduce((sum, figure) => sum + textEms(format(figure.cents)), 0) || 1
	);
	const rowRem = $derived(leadEms * (long ? 3 : 4) + figuresEms * 1.375);
</script>

<div data-hero class="@container rounded-3xl bg-hero" aria-busy={busy}>
	<dl
		data-theme="dark"
		style:--lead-ems={leadEms.toFixed(3)}
		style:--figures-ems={figuresEms.toFixed(3)}
		style:--row-lead={((long ? 3 : 4) / rowRem).toFixed(5)}
		style:--row-figure={(1.375 / rowRem).toFixed(5)}
		class="grid grid-cols-[auto_1fr] gap-x-7 gap-y-5 px-5 pt-5 pb-5.5 tabular-nums transition-opacity duration-150 @[52rem]:grid-cols-[1fr_auto_auto] @[52rem]:items-baseline-last @[52rem]:gap-x-12 @[52rem]:p-8 {busy
			? 'opacity-90'
			: ''}"
	>
		<div class="col-span-full @[52rem]:col-span-1">
			<dt class="text-[13px] text-zinc-500">{lead.label}</dt>
			<!-- A positive balance is ink on ink: only a negative one takes the money colour. -->
			<dd
				class="font-semibold tracking-[-0.02em] {lead.cents < 0
					? 'text-rose-600'
					: 'text-zinc-950'} {long
					? 'text-[min(2.25rem,9cqi,calc((100cqi-2.5rem)/var(--lead-ems)))] @[52rem]:text-[min(3rem,calc((100cqi-10rem)*var(--row-lead)))]'
					: 'text-[min(2.75rem,12cqi)] @[52rem]:text-[min(4rem,calc((100cqi-10rem)*var(--row-lead)))]'} leading-[1.1]!"
			>
				<RollingAmount cents={lead.cents} text={leadText} />
			</dd>
		</div>
		{#each figures as figure (figure.label)}
			<div>
				<dt class="text-[13px] text-zinc-500">{figure.label}</dt>
				<dd
					class="mt-0.5 text-[min(1.125rem,calc((100cqi-4.25rem)/var(--figures-ems)))] leading-[1.5556] font-semibold @[52rem]:text-[min(1.375rem,calc((100cqi-10rem)*var(--row-figure)))] {figure.tone ===
					'in'
						? 'text-emerald-600'
						: 'text-rose-600'}"
				>
					<RollingAmount cents={figure.cents} text={format(figure.cents)} />
				</dd>
			</div>
		{/each}
	</dl>
</div>
