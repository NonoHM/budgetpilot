<script lang="ts">
	import type { Snippet } from 'svelte';
	import { formatCents } from '$lib/money/display';
	import { getLocale } from '$lib/paraglide/runtime';
	import { baseDenomination } from '$lib/money/baseDenomination';
	import { fitRowFontSize, textEms, widestEms } from '$lib/domain/textFit';
	import type { Denomination } from '$lib/domain/money';
	import Icon from './Icon.svelte';
	import RollingAmount from './RollingAmount.svelte';

	/**
	 * The one ink card of a screen: the figure that answers its question, large, then the figures it
	 * is made of. Dark in both themes. Every amount is a total in the member's base.
	 */
	let {
		lead,
		figures,
		denomination,
		busy = false,
		children
	}: {
		/** `note`: a quiet line under the figure, such as the change from last month. */
		lead: { label: string; cents: number; note?: string };
		/**
		 * `text` in place of an amount: a date, in plain ink. An amount with no direction has no tone.
		 * `link`: where the text leads, and the name of that link, which holds the text.
		 */
		figures: ({ label: string; note?: string } & (
			| { cents: number; tone?: 'in' | 'out' }
			| { text: string; link?: { href: string; name: string } }
		))[];
		/** The pair of every amount, when they are not totals in the member's base. */
		denomination?: Denomination;
		/** The next figures are loading: these stay readable, dimmed. */
		busy?: boolean;
		/** A drawing of the same figures, under them. */
		children?: Snippet;
	} = $props();

	const format = (cents: number) =>
		formatCents(cents, getLocale(), denomination ?? baseDenomination());
	const leadText = $derived(format(lead.cents));
	const figureText = (figure: (typeof figures)[number]) =>
		'text' in figure ? figure.text : format(figure.cents);
	// Past eleven characters the large size no longer fits a 390 px screen.
	const long = $derived(leadText.length > 11);
	// What each size may take of the card once padding and gaps are out, so the largest amounts
	// shrink together instead of leaving it (#1744).
	const leadEms = $derived(widestEms([leadText]));
	const figuresEms = $derived(
		figures.reduce((sum, figure) => sum + textEms(figureText(figure)), 0) || 1
	);
	// On a phone the figures share a line down to 12 px, then take one each.
	const figureSize = $derived(
		fitRowFontSize(1.125, figures.map(figureText), `${1.75 * (figures.length - 1)}rem`, '2.5rem')
	);
	const rowRem = $derived(leadEms * (long ? 3 : 4) + figuresEms * 1.375);
</script>

<div data-hero class="@container rounded-3xl bg-hero" aria-busy={busy}>
	<dl
		data-theme="dark"
		style:--lead-ems={leadEms.toFixed(3)}
		style:--figure-size={figureSize}
		style:--row-lead={((long ? 3 : 4) / rowRem).toFixed(5)}
		style:--row-figure={(1.375 / rowRem).toFixed(5)}
		class="flex flex-wrap gap-x-7 gap-y-5 px-5 pt-5 pb-5.5 tabular-nums transition-opacity duration-150 @[52rem]:grid @[52rem]:grid-flow-col @[52rem]:grid-cols-[1fr] @[52rem]:items-baseline-last @[52rem]:gap-x-12 @[52rem]:p-8 {busy
			? 'opacity-90'
			: ''}"
	>
		<div class="basis-full">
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
			{#if lead.note}<dd class="mt-1 text-[13px] text-zinc-500">{lead.note}</dd>{/if}
		</div>
		{#each figures as figure (figure.label)}
			<div class="relative">
				<dt class="max-w-56 truncate text-[13px] text-zinc-500">{figure.label}</dt>
				<dd
					class="mt-0.5 text-(length:--figure-size) leading-[1.5556] font-semibold @[52rem]:text-[min(1.375rem,calc((100cqi-10rem)*var(--row-figure)))] {'text' in
						figure || !figure.tone
						? 'text-zinc-950'
						: figure.tone === 'in'
							? 'text-emerald-600'
							: 'text-rose-600'}"
				>
					{#if 'text' in figure && figure.link}
						<!-- The link covers its label too, so the whole figure answers a thumb. The address is
						     resolved by the screen that gives it. -->
						<!-- eslint-disable svelte/no-navigation-without-resolve -->
						<a
							href={figure.link.href}
							aria-label={figure.link.name}
							class="flex items-center gap-1 rounded-sm after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-zinc-400 lg:hover:underline"
						>
							{figure.text}
							<Icon name="chevron-right" class="h-4 w-4 text-zinc-500 rtl:-scale-x-100" />
						</a>
						<!-- eslint-enable svelte/no-navigation-without-resolve -->
					{:else if 'text' in figure}{figure.text}{:else}<RollingAmount
							cents={figure.cents}
							text={format(figure.cents)}
						/>{/if}
				</dd>
				<!-- On one row with the main figure, a note is level with its note. Without one it leaves the
				     flow, so the figures stay level whether they have a note or not. -->
				{#if figure.note}<dd
						class="text-xs text-zinc-500 {lead.note
							? ''
							: 'whitespace-nowrap @[52rem]:absolute @[52rem]:top-full'}"
					>
						{figure.note}
					</dd>{/if}
			</div>
		{/each}
	</dl>
	{#if children}
		<div class="transition-opacity duration-150 {busy ? 'opacity-90' : ''}">
			{@render children()}
		</div>
	{/if}
</div>
