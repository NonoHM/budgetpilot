<script lang="ts">
	import { resolve } from '$app/paths';
	import SecurityActivityList from '$lib/components/SecurityActivityList.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import LongList from '$lib/components/ui/LongList.svelte';
	import PageTrail from '$lib/components/ui/PageTrail.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import { shownCount, WORTH_SEARCHING } from '$lib/domain/paging';
	import type { ActivityFilter } from '$lib/domain/securityActivity';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { cardBase, pageShell, pageTitle } from '$lib/styles';
	import type { PageProps } from './$types';

	/** The member's security events, as far back as they are kept (#1911). */
	let { data }: PageProps = $props();

	const FILTERS: Record<ActivityFilter, () => string> = {
		sign_in: m.settings_activity_filter_sign_in,
		failed: m.settings_activity_filter_failed,
		other: m.settings_activity_filter_other
	};
	const filters = [
		{
			name: 'kind',
			label: m.settings_activity_filter_aria(),
			options: [
				{ value: '', label: m.settings_activity_filter_all() },
				...Object.entries(FILTERS).map(([value, label]) => ({ value, label: label() }))
			]
		}
	];
	const total = $derived(data.paging.total);
	const countLine = $derived(
		total === 1
			? m.settings_activity_count_one({ count: 1 })
			: m.settings_activity_count_many({ count: shownCount(data.paging, getLocale()) })
	);
</script>

<svelte:head>
	<title>{m.settings_activity_heading()} · BudgetPilot</title>
</svelte:head>

<main class={pageShell}>
	<section class="mx-auto max-w-3xl space-y-4">
		<PageTrail of="/settings/security-activity" />
		<div>
			<h1 class={pageTitle}>{m.settings_activity_heading()}</h1>
			<p class="mt-1 text-sm text-zinc-500">
				{m.settings_activity_kept({ days: data.retentionDays })}
			</p>
			{#if total > 0}
				<TapLink href={resolve('/settings?view=account#password')}>
					{m.settings_activity_advice()}
				</TapLink>
			{/if}
		</div>

		{#if total === 0 && data.kind === null}
			<EmptyState title={m.settings_activity_empty()} />
		{:else}
			<LongList
				paging={data.paging}
				count={countLine}
				filters={data.kind !== null || total > WORTH_SEARCHING ? filters : []}
			>
				<div class="{cardBase} overflow-hidden">
					<SecurityActivityList rows={data.events} />
				</div>
			</LongList>
		{/if}
	</section>
</main>
