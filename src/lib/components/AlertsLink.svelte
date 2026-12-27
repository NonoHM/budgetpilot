<script lang="ts">
	import { resolve } from '$app/paths';
	import { badgeCount } from '$lib/domain/alerts';
	import * as m from '$lib/paraglide/messages';
	import { transitionHover } from '$lib/styles';
	import Badge from './ui/Badge.svelte';
	import Icon from './ui/Icon.svelte';
	import Tooltip from './ui/Tooltip.svelte';

	// The way to the alerts, with how many are new (#1458): a row of the open column, or the bell
	// alone in the collapsed column and in the phone's header, where the number sits on its corner.
	let {
		count = 0,
		current = false,
		compact = false
	}: { count?: number; current?: boolean; compact?: boolean } = $props();

	// The number is said in words here, and drawn for the eye alone.
	const name = $derived(
		count === 0
			? m.nav_alerts()
			: count === 1
				? m.nav_alerts_unread_one()
				: m.nav_alerts_unread({ count })
	);
</script>

<Tooltip label={m.nav_alerts()} side="right" wrapperClass="block" disabled={!compact}>
	<a
		href={resolve('/alerts')}
		aria-label={name}
		aria-current={current ? 'page' : undefined}
		class="flex items-center gap-3 text-sm {compact
			? 'h-11 w-11 justify-center rounded-full lg:h-10 lg:w-10 lg:rounded-md'
			: 'h-10 rounded-md px-2.5'} {current
			? 'bg-surface-hover font-semibold text-ink'
			: 'font-medium text-zinc-600'} {transitionHover} hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink"
	>
		<span class="relative">
			<Icon name="alerts" class="h-5 w-5 shrink-0 {current ? 'stroke-[2.25]' : ''}" />
			{#if compact && count > 0}
				<span
					class="absolute -top-1.5 left-2.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-inverse px-1 font-sans text-[10px] leading-none font-semibold text-on-inverse tabular-nums"
					aria-hidden="true"
				>
					{badgeCount(count)}
				</span>
			{/if}
		</span>
		{#if !compact}
			<span class="flex-1 truncate">{m.nav_alerts()}</span>
			{#if count > 0}
				<span aria-hidden="true"><Badge tone="count">{badgeCount(count)}</Badge></span>
			{/if}
		{/if}
	</a>
</Tooltip>
