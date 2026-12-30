<script lang="ts">
	import Icon from './Icon.svelte';

	/** The eye of a show and hide button, struck through while pressing it would hide. */
	let { crossed, class: extraClass }: { crossed: boolean; class?: string } = $props();
</script>

<Icon name="eye" class={extraClass}>
	<path d="m2 2 20 20" pathLength="1" class={['stroke', { drawn: crossed }]} data-stroke />
</Icon>

<style>
	/* Past 1, so the round cap leaves no dot on the open eye. */
	.stroke {
		stroke-dasharray: 1 2;
		stroke-dashoffset: 1.2;
		transition: stroke-dashoffset 180ms cubic-bezier(0.23, 1, 0.32, 1);
	}
	.drawn {
		stroke-dashoffset: 0;
	}
</style>
