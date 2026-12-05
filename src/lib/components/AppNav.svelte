<script lang="ts">
	import { DropdownMenu } from 'bits-ui';
	import { resolve } from '$app/paths';
	import Menu from './ui/DropdownMenu.svelte';
	import { transitionHover } from '$lib/styles';
	import BrandLink from './ui/BrandLink.svelte';
	import AccountMenu from './AccountMenu.svelte';
	import type { NavSection } from '$lib/domain/navSection';
	import * as m from '$lib/paraglide/messages';

	let {
		active,
		userEmail,
		isAdmin
	}: { active: NavSection | null; userEmail: string; isAdmin: boolean } = $props();

	// Desktop column (#1272): the pages a member visits, then the ones that organise what they see,
	// grouped under a heading as Firefly III does. Settings and Admin stay in the account menu.
	const primaryItems = [
		{ key: 'dashboard', label: m.nav_dashboard(), href: '/' },
		{ key: 'transactions', label: m.nav_transactions(), href: '/transactions' },
		{ key: 'budgets', label: m.nav_budgets(), href: '/budgets' },
		{ key: 'upcoming-bills', label: m.nav_upcoming_bills(), href: '/upcoming-bills' },
		{ key: 'reports', label: m.nav_reports(), href: '/reports' },
		{ key: 'net-worth', label: m.nav_net_worth(), href: '/net-worth' }
	] as const;

	const organizeItems = [
		{ key: 'categories', label: m.nav_categories(), href: '/categories' },
		{ key: 'rules', label: m.nav_rules(), href: '/rules' },
		{ key: 'imports', label: m.nav_imports(), href: '/imports' }
	] as const;

	// Bottom bar stays at 5 items (4 tabs + "More"); the rest lives under "More" on mobile.
	const tabItems = [
		{ key: 'dashboard', label: m.nav_dashboard(), href: '/' },
		{ key: 'transactions', label: m.nav_transactions(), href: '/transactions' },
		{ key: 'budgets', label: m.nav_budgets(), href: '/budgets' },
		{ key: 'reports', label: m.nav_reports(), href: '/reports' }
	] as const;

	const moreItems = [
		{ key: 'upcoming-bills', label: m.nav_upcoming_bills(), href: '/upcoming-bills' },
		{ key: 'net-worth', label: m.nav_net_worth(), href: '/net-worth' },
		...organizeItems
	] as const;

	function isItemActive(key: NavSection) {
		return active === key;
	}

	const isMoreActive = $derived(moreItems.some((item) => item.key === active));

	let moreOpen = $state(false);
</script>

{#snippet dashboardIcon(cls: string)}
	<svg class={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75">
		<path d="M4 11.5 12 4l8 7.5M6 9.5V20h12V9.5" stroke-linecap="round" stroke-linejoin="round" />
	</svg>
{/snippet}

{#snippet transactionsIcon(cls: string)}
	<svg class={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75">
		<path d="M7 7h11l-3-3M17 17H6l3 3" stroke-linecap="round" stroke-linejoin="round" />
	</svg>
{/snippet}

{#snippet budgetsIcon(cls: string)}
	<svg class={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75">
		<path
			d="M4 7a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7Z"
			stroke-linecap="round"
			stroke-linejoin="round"
		/>
		<path d="M15 12h3" stroke-linecap="round" />
	</svg>
{/snippet}

{#snippet reportsIcon(cls: string)}
	<svg class={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75">
		<path d="M5 20V10M12 20V4M19 20v-7" stroke-linecap="round" stroke-linejoin="round" />
	</svg>
{/snippet}

{#snippet moreIcon(cls: string)}
	<svg class={cls} viewBox="0 0 24 24" fill="currentColor">
		<circle cx="5" cy="12" r="1.6" />
		<circle cx="12" cy="12" r="1.6" />
		<circle cx="19" cy="12" r="1.6" />
	</svg>
{/snippet}

{#snippet tabIcon(key: (typeof tabItems)[number]['key'], cls: string)}
	{#if key === 'dashboard'}
		{@render dashboardIcon(cls)}
	{:else if key === 'transactions'}
		{@render transactionsIcon(cls)}
	{:else if key === 'budgets'}
		{@render budgetsIcon(cls)}
	{:else}
		{@render reportsIcon(cls)}
	{/if}
{/snippet}

{#snippet sideLink(item: (typeof primaryItems)[number] | (typeof organizeItems)[number])}
	<li>
		<a
			class:bg-surface-hover={isItemActive(item.key)}
			class:font-semibold={isItemActive(item.key)}
			class:text-ink={isItemActive(item.key)}
			class:text-zinc-600={!isItemActive(item.key)}
			class="block rounded-md px-3 py-2 text-sm font-medium {transitionHover} hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
			href={resolve(item.href)}
			aria-current={isItemActive(item.key) ? 'page' : undefined}
		>
			{item.label}
		</a>
	</li>
{/snippet}

<div
	class="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-border bg-surface lg:flex"
>
	<div class="px-5 pt-6 pb-6">
		<BrandLink />
	</div>
	<nav class="flex-1 overflow-y-auto px-3" aria-label={m.nav_aria_main()}>
		<ul class="space-y-0.5">
			{#each primaryItems as item (item.key)}
				{@render sideLink(item)}
			{/each}
		</ul>
		<p id="app-nav-organize" class="mt-8 mb-1 px-3 text-xs font-medium text-muted">
			{m.nav_group_organize()}
		</p>
		<ul class="space-y-0.5" aria-labelledby="app-nav-organize">
			{#each organizeItems as item (item.key)}
				{@render sideLink(item)}
			{/each}
		</ul>
	</nav>
	<div class="flex items-center gap-3 px-4 py-4">
		<AccountMenu email={userEmail} {isAdmin} side="top" align="start" />
		<span class="min-w-0 truncate text-sm text-muted">{userEmail}</span>
	</div>
</div>

<!-- The current tab is told by its ink on the bar's own ground, no pill (owner 2026-12-05): a
     filled pill widened the tab in some languages; iOS and Material's bottom bars mark it the same way. -->
<nav class="nav-safe-area fixed inset-x-0 bottom-0 z-40 lg:hidden" aria-label={m.nav_aria_bottom()}>
	<div
		id="app-nav-mobile-floating"
		class="mx-4 flex items-stretch gap-0.5 rounded-3xl bg-surface p-1.5 shadow-lg"
	>
		{#each tabItems as item (item.key)}
			<a
				class="flex min-h-[44px] min-w-0 flex-1 flex-col items-center justify-center px-1 py-1.5 text-center"
				href={resolve(item.href)}
				aria-current={isItemActive(item.key) ? 'page' : undefined}
			>
				<span
					class:text-zinc-950={isItemActive(item.key)}
					class:text-muted={!isItemActive(item.key)}
					class="flex flex-col items-center gap-0.5 px-1 py-1.5 text-[11px] leading-tight font-medium transition-colors"
				>
					{@render tabIcon(item.key, 'h-5 w-5')}
					{item.label}
				</span>
			</a>
		{/each}
		<Menu
			bind:open={moreOpen}
			triggerAriaLabel={m.nav_more_aria()}
			triggerClass="flex min-h-[44px] min-w-0 flex-1 flex-col items-center justify-center px-1 py-1.5 text-center"
			contentClass="w-48"
			side="top"
			sideOffset={12}
		>
			{#snippet trigger()}
				<span
					class:text-zinc-950={isMoreActive}
					class:text-muted={!isMoreActive}
					class="flex flex-col items-center gap-0.5 px-1 py-1.5 text-[11px] leading-tight font-medium transition-colors"
				>
					{@render moreIcon('h-5 w-5')}
					{m.nav_more()}
				</span>
			{/snippet}
			<div class="py-1.5">
				{#each moreItems as item (item.key)}
					<DropdownMenu.Item>
						{#snippet child({ props })}
							<a
								{...props}
								class:font-semibold={isItemActive(item.key)}
								class:text-zinc-950={isItemActive(item.key)}
								class:text-zinc-700={!isItemActive(item.key)}
								class="block px-4 py-2.5 text-sm outline-none data-[highlighted]:bg-zinc-50"
								href={resolve(item.href)}
								aria-current={isItemActive(item.key) ? 'page' : undefined}
							>
								{item.label}
							</a>
						{/snippet}
					</DropdownMenu.Item>
				{/each}
			</div>
		</Menu>
	</div>
</nav>

<style>
	.nav-safe-area {
		margin-bottom: calc(env(safe-area-inset-bottom) + 1rem);
	}
</style>
