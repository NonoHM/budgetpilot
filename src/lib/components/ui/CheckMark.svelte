<script lang="ts">
	import { transitionHover } from '$lib/styles';
	import Icon from './Icon.svelte';

	/** The round check of a row, drawn beside a native checkbox that says the same (`CheckRow`). */
	let {
		checked,
		mixed = false,
		disabled = false,
		draw = false
	}: {
		checked: boolean;
		/** Some of what it stands for is checked, not all. */
		mixed?: boolean;
		disabled?: boolean;
		/** Traced, where the member has just checked it. */
		draw?: boolean;
	} = $props();
</script>

<span
	aria-hidden="true"
	class="grid size-6 shrink-0 place-items-center rounded-full {transitionHover} {checked || mixed
		? disabled
			? 'bg-zinc-200 text-zinc-600'
			: 'bg-zinc-900 text-surface'
		: 'border-[1.5px] border-zinc-500'}"
>
	{#if mixed}
		<Icon name="less" class="size-4" />
	{:else if checked}
		<Icon name="check" class="size-4" {draw} />
	{/if}
</span>
