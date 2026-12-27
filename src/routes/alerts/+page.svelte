<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import Button from '$lib/components/Button.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Icon, { type IconName } from '$lib/components/ui/Icon.svelte';
	import LeftOutNotice from '$lib/components/ui/LeftOutNotice.svelte';
	import type { Alert } from '$lib/domain/alerts';
	import { formatCents } from '$lib/domain/budget';
	import { categoryDisplayName } from '$lib/domain/categoryLabels';
	import { formatShortDate, formatShortRange } from '$lib/domain/dateFormat';
	import { enhance } from '$lib/forms/enhance';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { pressable } from '$lib/press';
	import {
		cardBase,
		headerAction,
		headerActions,
		pageShell,
		pageTitle,
		pressSurface,
		pressTransition,
		transitionHover
	} from '$lib/styles';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	// Opening the page is seeing its alerts, so the bell clears at once. The dots stay for this
	// visit, or what was new could never be told from the rest.
	const unread = () => data.alerts.filter((row) => row.unread).map(({ alert }) => alert.key);
	let newHere = $state.raw(untrack(unread));
	let seenForm = $state<HTMLFormElement>();
	onMount(() => {
		if (newHere.length > 0) seenForm?.requestSubmit();
	});
	// An alert that arrives while the page is open (the bell pressed again) is seen here too.
	$effect(() => {
		const arrived = unread().filter((key) => !untrack(() => newHere).includes(key));
		if (arrived.length === 0) return;
		newHere = [...untrack(() => newHere), ...arrived];
		void tick().then(() => seenForm?.requestSubmit());
	});

	const locale = getLocale();
	const day = (iso: string) => formatShortDate(iso, locale);

	type Row = { icon: IconName; title: string; line: string; href: string };

	function describe(alert: Alert): Row {
		switch (alert.kind) {
			case 'consent': {
				const bank = alert.bank ?? m.alerts_bank_unnamed();
				return {
					icon: 'unplug',
					title: alert.expiresOn
						? m.alerts_consent_soon({ bank, date: day(alert.expiresOn) })
						: m.alerts_consent_ended({ bank }),
					line: m.alerts_consent_line(),
					href: resolve('/imports/bank-connections')
				};
			}
			case 'balance':
				return {
					icon: 'net-worth',
					title: m.alerts_balance({ account: alert.account }),
					line: formatCents(alert.balanceCents, locale, alert),
					href: resolve('/net-worth')
				};
			case 'budget': {
				const category = categoryDisplayName(alert.category);
				return {
					icon: 'budgets',
					title:
						alert.status === 'over_budget'
							? m.alerts_budget_over({ category })
							: m.alerts_budget_near({ category }),
					line: `${formatCents(alert.spentCents, locale, alert)} / ${formatCents(alert.limitCents, locale, alert)}`,
					href: resolve('/budgets')
				};
			}
			case 'charge':
				return {
					icon: 'transactions',
					title: m.alerts_charge({ label: alert.label }),
					line: `${formatCents(alert.amountCents, locale, alert)} · ${day(alert.date)}`,
					href: `${resolve('/transactions')}?ids=${encodeURIComponent(alert.transactionId)}`
				};
			case 'digest':
				return {
					icon: 'reports',
					title: m.alerts_digest({ range: formatShortRange(alert.from, alert.to, locale) }),
					line: data.digest
						? m.alerts_digest_line({
								expenses: formatCents(data.digest.expenseCents, locale, data.digest),
								income: formatCents(data.digest.incomeCents, locale, data.digest)
							})
						: '',
					href: `${resolve('/transactions')}?from=${alert.from}&to=${alert.to}`
				};
		}
	}
</script>

<svelte:head>
	<title>{m.alerts_page_title()}</title>
</svelte:head>

<main class={pageShell}>
	<section class="mx-auto max-w-3xl space-y-4">
		<header class="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
			<h1 class={pageTitle}>{m.nav_alerts()}</h1>
			<div data-header-actions class={headerActions}>
				<Button href={resolve('/settings/alerts')} variant="secondary" class={headerAction}>
					{m.alerts_open_settings()}
				</Button>
			</div>
		</header>

		<form
			method="POST"
			action="?/seen"
			hidden
			bind:this={seenForm}
			use:enhance={() =>
				async ({ result }) => {
					if (result.type === 'success') await invalidateAll();
				}}
		>
			{#each newHere as key (key)}<input type="hidden" name="key" value={key} />{/each}
		</form>

		{#if data.alerts.length === 0}
			<EmptyState
				title={data.allOff ? m.alerts_all_off() : m.alerts_empty_title()}
				description={data.allOff ? undefined : m.alerts_empty_description()}
			>
				{#snippet icon()}<Icon name="alerts" class="h-5 w-5" />{/snippet}
			</EmptyState>
		{:else}
			<ul class="divide-y divide-zinc-100 overflow-hidden {cardBase}">
				{#each data.alerts as { alert } (alert.key)}
					{@const row = describe(alert)}
					<li>
						<!-- Every href is built with `resolve` in `describe`. -->
						<!-- eslint-disable svelte/no-navigation-without-resolve -->
						<a
							use:pressable
							href={row.href}
							class="flex min-h-16 items-center gap-3 px-4 py-3 hover:bg-zinc-50 {transitionHover} {pressTransition} {pressSurface} focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none focus-visible:ring-inset"
						>
							<!-- eslint-enable svelte/no-navigation-without-resolve -->
							<Icon name={row.icon} class="h-5 w-5 shrink-0 text-zinc-500" />
							<span class="min-w-0 flex-1">
								<span class="flex items-center gap-2 text-sm font-semibold text-zinc-900">
									<span class="min-w-0 break-words">{row.title}</span>
									{#if newHere.includes(alert.key)}
										<span class="h-2 w-2 shrink-0 rounded-full bg-inverse">
											<span class="sr-only">{m.alerts_new()}</span>
										</span>
									{/if}
								</span>
								<span class="mt-0.5 block text-sm text-zinc-500 tabular-nums">{row.line}</span>
							</span>
							<Icon name="chevron-right" class="h-4 w-4 shrink-0 text-zinc-400 rtl:-scale-x-100" />
						</a>
						{#if alert.kind === 'digest' && data.digest}
							<LeftOutNotice leftOut={data.digest.leftOut} class="px-4 pb-3 pl-12" />
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
	</section>
</main>
