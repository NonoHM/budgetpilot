<script lang="ts">
	import type { Snippet } from 'svelte';
	import { resolve } from '$app/paths';
	import * as m from '$lib/paraglide/messages';
	import { pageTitle } from '$lib/styles';

	/** The title of /admin and its tabs, each an address of its own. */
	let { on, actions }: { on: 'members' | 'invitations' | 'settings'; actions?: Snippet } = $props();

	const tabs = [
		{ id: 'members', href: resolve('/admin'), label: m.admin_view_members() },
		{
			id: 'invitations',
			href: resolve('/admin/invitations'),
			label: m.admin_invitations_heading()
		},
		{
			id: 'settings',
			href: resolve('/admin/settings/[[category=adminSettings]]', {}),
			label: m.admin_view_settings()
		}
	];
</script>

<div class="mb-4 space-y-4">
	<div class="flex flex-col gap-4 lg:min-h-9 lg:flex-row lg:items-start lg:justify-between">
		<h1 class={pageTitle}>{m.admin_heading()}</h1>
		{@render actions?.()}
	</div>
	<nav aria-label={m.admin_heading()}>
		<ul class="flex gap-5 border-b border-zinc-200">
			{#each tabs as tab (tab.id)}
				<li>
					<!-- eslint-disable svelte/no-navigation-without-resolve -- resolved above -->
					<a
						href={tab.href}
						aria-current={tab.id === on ? 'page' : undefined}
						class="inline-flex min-h-11 items-center border-b-2 text-sm font-medium transition-colors {tab.id ===
						on
							? 'border-zinc-900 text-zinc-900'
							: 'border-transparent text-zinc-500 hover:text-zinc-900'}"
					>
						{tab.label}
					</a>
					<!-- eslint-enable svelte/no-navigation-without-resolve -->
				</li>
			{/each}
		</ul>
	</nav>
</div>
