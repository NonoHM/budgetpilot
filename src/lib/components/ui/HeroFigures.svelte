<script lang="ts">
	import { formatCents } from '$lib/domain/budget';
	import { getLocale } from '$lib/paraglide/runtime';
	import { baseDenomination } from '$lib/money/baseDenomination';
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
	// Past a million, or below minus ten thousand, the large size no longer fits a 390 px screen.
	const long = $derived(leadText.length > 11);
</script>

<div data-hero class="@container rounded-3xl bg-hero squircle" aria-busy={busy}>
	<dl
		data-theme="dark"
		class="grid grid-cols-[auto_1fr] gap-x-7 gap-y-5 px-5 pt-5 pb-5.5 tabular-nums transition-opacity duration-150 @[52rem]:grid-cols-[1fr_auto_auto] @[52rem]:items-end @[52rem]:gap-x-12 @[52rem]:p-8 {busy
			? 'opacity-60'
			: ''}"
	>
		<div class="col-span-full @[52rem]:col-span-1">
			<dt class="text-[13px] text-zinc-500">{lead.label}</dt>
			<!-- A positive balance is ink on ink: only a negative one takes the money colour. -->
			<dd
				class="font-semibold tracking-[-0.02em] {lead.cents < 0
					? 'text-rose-600'
					: 'text-zinc-950'} {long
					? 'text-[min(2.25rem,9cqi)] @[52rem]:text-5xl'
					: 'text-[min(2.75rem,12cqi)] @[52rem]:text-[4rem]'} leading-[1.1]!"
			>
				<RollingAmount cents={lead.cents} text={leadText} />
			</dd>
		</div>
		{#each figures as figure (figure.label)}
			<div>
				<dt class="text-[13px] text-zinc-500">{figure.label}</dt>
				<dd
					class="mt-0.5 text-lg font-semibold @[52rem]:text-[1.375rem] {figure.tone === 'in'
						? 'text-emerald-600'
						: 'text-rose-600'}"
				>
					<RollingAmount cents={figure.cents} text={format(figure.cents)} />
				</dd>
			</div>
		{/each}
	</dl>
</div>
