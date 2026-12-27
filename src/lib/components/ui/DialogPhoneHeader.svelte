<script lang="ts">
	import Icon, { type IconName } from './Icon.svelte';

	/**
	 * What a `compact` Modal shows below lg in place of its own header: an icon, then the title and
	 * the description, centered. Marked aria-hidden, because Modal's sr-only title and description
	 * already name the dialog and a screen reader would say them twice.
	 */
	let {
		title,
		description,
		tone = 'default',
		icon
	}: {
		title: string;
		description?: string;
		tone?: 'default' | 'danger';
		/** An exclamation mark when left out: right for a warning, not for a form. */
		icon?: IconName;
	} = $props();
</script>

<div class="flex flex-col items-center gap-3 text-center lg:hidden" aria-hidden="true">
	<div
		class="flex h-12 w-12 items-center justify-center rounded-full {tone === 'danger'
			? 'bg-rose-50'
			: 'bg-zinc-100'}"
	>
		{#if icon}
			<Icon name={icon} class="h-6 w-6 text-zinc-500" />
		{:else}
			<Icon
				name="warning-circle"
				class="h-6 w-6 {tone === 'danger' ? 'text-rose-600' : 'text-zinc-500'}"
			/>
		{/if}
	</div>
	<p class="font-heading text-base font-bold text-zinc-950">{title}</p>
	{#if description}
		<p class="text-sm whitespace-pre-line text-zinc-500">{description}</p>
	{/if}
</div>
