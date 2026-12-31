<script lang="ts">
	import { page } from '$app/state';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Button from '$lib/components/Button.svelte';
	import EndSessionDialog, { type EndedSession } from '$lib/components/EndSessionDialog.svelte';
	import SessionList from '$lib/components/SessionList.svelte';
	import LongList from '$lib/components/ui/LongList.svelte';
	import PageTrail from '$lib/components/ui/PageTrail.svelte';
	import { shownCount } from '$lib/domain/paging';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { cardBase, pageShell, pageTitle } from '$lib/styles';
	import type { PageProps } from './$types';

	/** Every open session (#1911): this one first, then the last used. */
	let { data, form }: PageProps = $props();

	let ending = $state<EndedSession>(null);
	const total = $derived(data.paging.total);
	const narrowed = $derived(Boolean(page.url.searchParams.get('q')));
	const countLine = $derived(
		total === 1
			? m.settings_sessions_count_one({ count: 1 })
			: m.settings_sessions_count_many({ count: shownCount(data.paging, getLocale()) })
	);
</script>

<svelte:head>
	<title>{m.settings_sessions_heading()} · BudgetPilot</title>
</svelte:head>

<main class={pageShell}>
	<section class="mx-auto max-w-3xl space-y-4">
		<PageTrail of="/settings/sessions" />
		<div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
			<h1 class={pageTitle}>{m.settings_sessions_heading()}</h1>
			<!-- It ends every other one, so never beside a search that hides some. -->
			{#if total > 1 && !narrowed}
				<Button
					type="button"
					variant="secondary"
					size="sm"
					class="max-lg:h-11"
					aria-label={m.settings_logout_other_sessions()}
					onclick={() => (ending = 'others')}
				>
					{m.settings_logout_others()}
				</Button>
			{/if}
		</div>
		{#if form?.sessionsSuccess}
			{#key form}
				<AlertBanner variant="success">{form.sessionsSuccess}</AlertBanner>
			{/key}
		{/if}
		{#if form?.sessionsError}
			<AlertBanner variant="error">{form.sessionsError}</AlertBanner>
		{/if}

		<LongList paging={data.paging} count={countLine} search={m.settings_sessions_search()}>
			<div class={cardBase}>
				<SessionList sessions={data.sessions} onEnd={(session) => (ending = session)} />
			</div>
		</LongList>
	</section>
</main>

<EndSessionDialog
	bind:ending
	here={page.url}
	access={data.access}
	accessTokens={data.accessTokens}
/>
