<script lang="ts">
	import ChartReader from '../ChartReader.svelte';

	let {
		marks = [
			{ key: 'a', at: 0.1, label: 'First, 10' },
			{ key: 'b', at: 0.5, label: 'Second, 20' },
			{ key: 'c', at: 0.9, label: 'Third, 30' }
		]
	}: { marks?: { key: string; at: number; label: string }[] } = $props();
</script>

<div style:padding-bottom="100px" style:width="400px">
	<ChartReader label="Payments" {marks}>
		{#snippet drawing(read)}
			<div data-drawing data-read={read?.key ?? ''} style:height="60px"></div>
		{/snippet}
		{#snippet axis()}<div style:height="20px">1 to 31</div>{/snippet}
		{#snippet card(mark)}<p data-card>{mark.label}</p>{/snippet}
	</ChartReader>
</div>
<button type="button" data-elsewhere>Elsewhere</button>
