<script lang="ts">
	import AppNav from './AppNav.svelte';
	import BrandLink from './ui/BrandLink.svelte';
	import AccountMenu from './AccountMenu.svelte';
	import type { NavSection } from '$lib/domain/navSection';

	let {
		active,
		userEmail,
		isAdmin,
		collapsed,
		ontoggle
	}: {
		active: NavSection | null;
		userEmail: string;
		isAdmin: boolean;
		collapsed: boolean;
		ontoggle: () => void;
	} = $props();
</script>

<!-- Below `lg` only: from `lg` the left column in `AppNav` carries the brand and the account menu. -->
<header class="border-b border-border bg-surface lg:hidden">
	<div class="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
		<div class="min-w-0">
			<BrandLink />
		</div>
		<AccountMenu email={userEmail} {isAdmin} />
	</div>
</header>
<AppNav {active} {userEmail} {isAdmin} {collapsed} {ontoggle} />
