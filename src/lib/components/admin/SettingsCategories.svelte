<script lang="ts">
	import { resolve } from '$app/paths';
	import { ADMIN_SETTINGS_CATEGORIES, type AdminSettingsCategory } from '$lib/domain/adminSettings';
	import { ADMIN_SETTINGS_LABELS } from '$lib/navigation/adminSettings';
	import * as m from '$lib/paraglide/messages';
	import { pressable } from '$lib/press';
	import {
		pressInset,
		pressNeutral,
		pressTransition,
		pressSurface,
		transitionHover
	} from '$lib/styles';
	import Icon from '$lib/components/ui/Icon.svelte';

	/**
	 * The list of the pages of Admin > Settings (#1878). On a phone it is a screen, each line saying
	 * what is in force; from `lg` it stays beside the settings, so another page is one press away.
	 */
	let {
		current,
		opened,
		values
	}: {
		/** The page the address names, or null on the list itself. */
		current: AdminSettingsCategory | null;
		/** The one drawn beside the list, which is the first when the address names none. */
		opened: AdminSettingsCategory;
		values: Record<AdminSettingsCategory, string>;
	} = $props();
</script>

<nav aria-label={m.admin_view_settings()}>
	<ul
		class="divide-y divide-zinc-100 overflow-hidden rounded-3xl border border-zinc-200 bg-white lg:space-y-0.5 lg:divide-y-0 lg:overflow-visible lg:rounded-none lg:border-0 lg:bg-transparent"
	>
		{#each ADMIN_SETTINGS_CATEGORIES as id (id)}
			{@const { label, icon } = ADMIN_SETTINGS_LABELS[id]}
			<li>
				<a
					use:pressable
					href={resolve('/admin/settings/[[category=adminSettings]]', { category: id })}
					aria-current={current === id ? 'page' : undefined}
					class={[
						'flex min-h-16 items-center gap-4 px-5 py-3 text-sm font-medium text-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none focus-visible:ring-inset',
						'lg:min-h-11 lg:gap-3 lg:rounded-lg lg:px-3 lg:py-1.5',
						transitionHover,
						pressTransition,
						pressSurface,
						pressInset,
						pressNeutral,
						opened === id
							? 'max-lg:hover:bg-zinc-50 lg:bg-zinc-200/60 lg:font-semibold lg:text-zinc-950'
							: 'hover:bg-zinc-50 lg:text-zinc-600 lg:hover:bg-zinc-200/60 lg:hover:text-zinc-950'
					]}
				>
					<Icon name={icon} class="size-5 shrink-0 text-zinc-500 lg:size-4 lg:text-current" />
					<span class="min-w-0 flex-1">
						{label()}
						<span class="block truncate font-normal text-zinc-500 lg:hidden">{values[id]}</span>
					</span>
					<Icon
						name="chevron-right"
						class="size-4 shrink-0 text-zinc-400 lg:hidden rtl:-scale-x-100"
					/>
				</a>
			</li>
		{/each}
	</ul>
</nav>
