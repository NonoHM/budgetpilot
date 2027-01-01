<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import { SUMMARY_ROWS } from '$lib/domain/paging';
	import AlertBanner from '../AlertBanner.svelte';
	import InfoTip from './InfoTip.svelte';
	import SeeAll from './SeeAll.svelte';

	/**
	 * What one action left out, in one message however many lines it takes: the files of a choice that
	 * were refused, the accounts a sync skipped. `help` is what to do about it, behind the info icon.
	 */
	let {
		lines = $bindable(),
		help,
		variant = 'error',
		size,
		class: extraClass
	}: {
		lines: string[];
		help?: string;
		variant?: ComponentProps<typeof AlertBanner>['variant'];
		size?: 'sm';
		class?: string;
	} = $props();

	const uid = $props.id();
	let all = $state(false);
</script>

{#snippet info()}
	{#if help}<span class="-my-2.5 -mr-2.5 shrink-0"><InfoTip text={help} /></span>{/if}
{/snippet}

{#if lines.length > 0}
	<AlertBanner {variant} {size} class={extraClass} onDismiss={() => (lines = [])} action={info}>
		<span id="lines-{uid}" class="block">
			{#each all ? lines : lines.slice(0, SUMMARY_ROWS) as line, index (index)}
				<span class="block wrap-anywhere">{line}</span>
			{/each}
		</span>
		{#if lines.length > SUMMARY_ROWS}
			<SeeAll count={lines.length} controls="lines-{uid}" bind:all class="justify-start!" />
		{/if}
	</AlertBanner>
{/if}
