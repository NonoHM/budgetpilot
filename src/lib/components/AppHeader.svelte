<script lang="ts">
	import AppNav from './AppNav.svelte';
	import BrandLink from './ui/BrandLink.svelte';
	import AccountMenu from './AccountMenu.svelte';
	import AlertsLink from './AlertsLink.svelte';
	import AmountsToggle from './AmountsToggle.svelte';
	import SearchButton from './SearchButton.svelte';
	import type { NavGroup } from '$lib/domain/navColumn';
	import type { NavSection } from '$lib/domain/navSection';

	let {
		active,
		userEmail,
		userName,
		isAdmin,
		collapsed,
		ontoggle,
		folded,
		onfold,
		onsearch,
		alertCount = 0,
		bubble = false
	}: {
		active: NavSection | null;
		userEmail: string;
		userName?: string;
		isAdmin: boolean;
		collapsed: boolean;
		ontoggle: () => void;
		folded: readonly NavGroup[];
		onfold: (group: NavGroup) => void;
		onsearch: () => void;
		alertCount?: number;
		bubble?: boolean;
	} = $props();
</script>

<!-- Below `lg` only: from `lg` the left column in `AppNav` carries the brand and the account menu. -->
<header class="border-b border-border bg-surface lg:hidden">
	<div class="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
		<div class="min-w-0">
			<BrandLink shrinks />
		</div>
		<!-- The bell is taller than the avatar: the header keeps its height. -->
		<div class="-my-1 flex items-center gap-1">
			<SearchButton {onsearch} phone />
			<AmountsToggle compact />
			<AlertsLink count={alertCount} current={active === 'alerts'} compact />
			<AccountMenu email={userEmail} name={userName} {isAdmin} />
		</div>
	</div>
</header>
<AppNav
	{active}
	{userEmail}
	{userName}
	{isAdmin}
	{collapsed}
	{ontoggle}
	{folded}
	{onfold}
	{onsearch}
	{alertCount}
	{bubble}
/>
