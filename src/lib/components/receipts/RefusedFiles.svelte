<script lang="ts">
	import { SUMMARY_ROWS } from '$lib/domain/paging';
	import AlertBanner from '../AlertBanner.svelte';
	import SeeAll from '../ui/SeeAll.svelte';

	/** The files of one choice that were refused, in one message however many they are. */
	let {
		lines = $bindable(),
		size,
		class: extraClass
	}: { lines: string[]; size?: 'sm'; class?: string } = $props();

	const uid = $props.id();
	let all = $state(false);
</script>

{#if lines.length > 0}
	<AlertBanner variant="error" {size} class={extraClass} onDismiss={() => (lines = [])}>
		<span id="refused-{uid}" class="block">
			{#each all ? lines : lines.slice(0, SUMMARY_ROWS) as line, index (index)}
				<span class="block wrap-anywhere">{line}</span>
			{/each}
		</span>
		{#if lines.length > SUMMARY_ROWS}
			<SeeAll count={lines.length} controls="refused-{uid}" bind:all class="justify-start!" />
		{/if}
	</AlertBanner>
{/if}
