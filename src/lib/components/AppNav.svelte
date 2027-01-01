<script lang="ts">
	import { onMount } from 'svelte';
	import { DropdownMenu } from 'bits-ui';
	import { resolve } from '$app/paths';
	import Menu from './ui/DropdownMenu.svelte';
	import Icon from './ui/Icon.svelte';
	import IconButton from './ui/IconButton.svelte';
	import Collapsible from './ui/Collapsible.svelte';
	import Tooltip from './ui/Tooltip.svelte';
	import { transitionColumn, transitionHover } from '$lib/styles';
	import BrandLink from './ui/BrandLink.svelte';
	import BrandSymbol from './ui/BrandSymbol.svelte';
	import AccountMenu from './AccountMenu.svelte';
	import AlertsLink from './AlertsLink.svelte';
	import AmountsToggle from './AmountsToggle.svelte';
	import SearchButton from './SearchButton.svelte';
	import type { NavGroup } from '$lib/domain/navColumn';
	import type { NavSection } from '$lib/domain/navSection';
	import { isShortcut, onMac, shortcutLabel } from '$lib/domain/shortcut';
	import { shownIdentity } from '$lib/shownIdentity';
	import * as m from '$lib/paraglide/messages';

	let {
		active,
		userEmail,
		userName,
		isAdmin,
		collapsed,
		ontoggle,
		folded: foldedGroups,
		onfold,
		onsearch,
		alertCount = 0,
		bubble = false
	}: {
		active: NavSection | null;
		userEmail: string;
		userName?: string;
		isAdmin: boolean;
		/** Desktop column only: icons without their labels. */
		collapsed: boolean;
		ontoggle: () => void;
		/** The open column's groups shown as their heading alone, plus the current page. */
		folded: readonly NavGroup[];
		onfold: (group: NavGroup) => void;
		onsearch: () => void;
		/** Alerts not seen yet. */
		alertCount?: number;
		/** The assistant's bubble ends the bottom bar, which leaves it the place. */
		bubble?: boolean;
	} = $props();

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
		{ key: 'imports', label: m.nav_imports(), href: '/imports' },
		{ key: 'receipts', label: m.nav_receipts(), href: '/receipts' }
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
	/** Beside the bubble five equal tabs are too narrow for their words, so each takes its own. */
	const tab = $derived(bubble ? 'min-[24.375rem]:flex-auto min-[24.375rem]:px-0.5' : '');

	const toggleLabel = $derived(collapsed ? m.nav_expand() : m.nav_collapse());

	let column = $state<HTMLElement>();
	// Only the browser knows its keyboard, so the server renders the common case.
	let mac = $state(false);
	onMount(() => {
		mac = onMac();
	});

	function handleShortcut(event: KeyboardEvent): void {
		if (!isShortcut(event, 'b', mac) || event.defaultPrevented) return;
		const typing =
			event.target instanceof HTMLElement &&
			(event.target.isContentEditable || event.target.matches('input, textarea, select'));
		// No column below `lg`, and nothing moves behind a dialog.
		if (typing || !column?.checkVisibility() || document.querySelector('[aria-modal="true"]'))
			return;
		event.preventDefault();
		ontoggle();
	}
</script>

{#snippet sideLink(item: (typeof primaryItems)[number] | (typeof organizeItems)[number])}
	<li>
		<Tooltip label={item.label} side="right" wrapperClass="block" disabled={!collapsed}>
			<a
				class:bg-surface-hover={isItemActive(item.key)}
				class:font-semibold={isItemActive(item.key)}
				class:text-ink={isItemActive(item.key)}
				class:text-zinc-600={!isItemActive(item.key)}
				class="flex h-10 items-center gap-3 rounded-md px-2.5 text-sm font-medium {transitionHover} hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink"
				href={resolve(item.href)}
				aria-current={isItemActive(item.key) ? 'page' : undefined}
			>
				<!-- The heavier stroke is the semibold's counterpart, all that is left once collapsed. -->
				<Icon
					name={item.key}
					class="h-5 w-5 shrink-0 {isItemActive(item.key) ? 'stroke-[2.25]' : ''}"
				/>
				<span class={collapsed ? 'sr-only' : 'truncate'}>{item.label}</span>
			</a>
		</Tooltip>
	</li>
{/snippet}

<!-- Every icon sits at the same place in both states, so nothing moves under the pointer: the
     collapsed column is the open one with its labels gone. -->
{#snippet sideList(
	items: readonly ((typeof primaryItems)[number] | (typeof organizeItems)[number])[],
	labelledby?: string
)}
	<ul class="space-y-0.5" aria-labelledby={labelledby}>
		{#each items as item (item.key)}
			{@render sideLink(item)}
		{/each}
	</ul>
{/snippet}

<svelte:window onkeydown={handleShortcut} />

<div
	bind:this={column}
	class="fixed inset-y-0 left-0 z-30 hidden flex-col border-r border-border bg-surface lg:flex {transitionColumn} {collapsed
		? 'w-16'
		: 'w-60'}"
>
	<div class="group/brand flex h-20 shrink-0 items-center overflow-hidden px-2.5">
		<!-- Open, a bubble beside the button would cut through the wordmark, so it goes below. -->
		<Tooltip
			label={toggleLabel}
			shortcut={shortcutLabel('B', mac)}
			side={collapsed ? 'right' : 'below'}
		>
			<!-- The symbol rests here and gives way to the icon when the brand is pointed at, its name
			     included, on keyboard focus, and always on a screen that cannot hover. -->
			<IconButton
				label={toggleLabel}
				aria-keyshortcuts={mac ? 'Meta+B' : 'Control+B'}
				onclick={ontoggle}
			>
				<span
					class="hidden [@media(hover:hover)]:group-[:not(:hover,:has(:focus-visible))]/brand:block"
				>
					<BrandSymbol />
				</span>
				<Icon
					name={collapsed ? 'sidebar-open' : 'sidebar-close'}
					class="h-5 w-5 [@media(hover:hover)]:group-[:not(:hover,:has(:focus-visible))]/brand:hidden"
				/>
			</IconButton>
		</Tooltip>
		{#if !collapsed}
			<BrandLink symbol={false} />
		{/if}
	</div>
	<div class="px-3 pb-3">
		<SearchButton {onsearch} {mac} compact={collapsed} />
	</div>
	<nav class="flex-1 overflow-x-hidden overflow-y-auto px-3" aria-label={m.nav_aria_main()}>
		{@render sideList(primaryItems)}
		{#if collapsed}
			<!-- Icons only: no heading to press, so a folded group shows whole. -->
			<div class="mt-6 mb-1 flex h-6 items-center px-2.5">
				<p id="app-nav-organize" class="sr-only">{m.nav_group_organize()}</p>
				<span class="h-px flex-1 bg-border"></span>
			</div>
			{@render sideList(organizeItems, 'app-nav-organize')}
		{:else}
			<!-- Same height as the line above, so no icon moves between the two states. -->
			<div class="mt-3">
				<Collapsible
					label={m.nav_group_organize()}
					open={!foldedGroups.includes('organize')}
					ontoggle={() => onfold('organize')}
				>
					{@render sideList(organizeItems)}
					{#snippet folded()}
						{@const current = organizeItems.filter((item) => isItemActive(item.key))}
						{#if current.length > 0}{@render sideList(current)}{/if}
					{/snippet}
				</Collapsible>
			</div>
		{/if}
	</nav>
	<div class="space-y-0.5 px-3 pt-2">
		<AmountsToggle compact={collapsed} />
		<AlertsLink count={alertCount} current={active === 'alerts'} compact={collapsed} />
	</div>
	<div class="flex items-center gap-3 px-3.5 py-4">
		<AccountMenu email={userEmail} name={userName} {isAdmin} side="top" align="start" />
		{#if !collapsed}
			<span class="min-w-0 truncate text-sm {userName ? 'font-medium text-ink' : 'text-muted'}">
				{shownIdentity(userName ?? userEmail)}
			</span>
		{/if}
	</div>
</div>

<!-- The current tab is told by its ink on the bar's own ground, no pill (owner 2026-12-05): a
     filled pill widened the tab in some languages; iOS and Material's bottom bars mark it the same way. -->
<nav class="nav-safe-area fixed inset-x-0 bottom-0 z-40 lg:hidden" aria-label={m.nav_aria_bottom()}>
	<div
		id="app-nav-mobile-floating"
		class="mx-4 {bubble
			? 'min-[24.375rem]:mr-[4.75rem]'
			: ''} flex items-stretch gap-0.5 rounded-3xl bg-surface p-1.5 shadow-lg"
	>
		{#each tabItems as item (item.key)}
			<a
				class="flex min-h-[44px] min-w-0 flex-1 flex-col items-center justify-center px-1 py-1.5 text-center {tab} {bubble
					? 'min-[24.375rem]:min-w-min'
					: ''}"
				href={resolve(item.href)}
				aria-current={isItemActive(item.key) ? 'page' : undefined}
			>
				<span
					class:text-zinc-950={isItemActive(item.key)}
					class:text-muted={!isItemActive(item.key)}
					class="flex flex-col items-center gap-0.5 {bubble
						? 'px-1 min-[24.375rem]:px-0'
						: 'px-1'} py-1.5 text-[11px] leading-tight font-medium transition-colors"
				>
					<Icon name={item.key} class="h-5 w-5" />
					{item.label}
				</span>
			</a>
		{/each}
		<Menu
			bind:open={moreOpen}
			triggerAriaLabel={m.nav_more_aria()}
			triggerClass="flex min-h-[44px] min-w-0 flex-1 flex-col items-center justify-center px-1 py-1.5 text-center {tab} {bubble
				? 'min-[24.375rem]:min-w-11'
				: ''}"
			contentClass="w-48"
			side="top"
			sideOffset={12}
		>
			{#snippet trigger()}
				<span
					class:text-zinc-950={isMoreActive}
					class:text-muted={!isMoreActive}
					class="flex flex-col items-center gap-0.5 {bubble
						? 'px-1 min-[24.375rem]:px-0'
						: 'px-1'} py-1.5 text-[11px] leading-tight font-medium transition-colors"
				>
					<Icon name="more" class="h-5 w-5" />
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

	/* A screen's own bar of actions takes its place while the member ticks rows (#1879). */
	:global(body:has([data-bottom-bar])) .nav-safe-area {
		display: none;
	}
</style>
