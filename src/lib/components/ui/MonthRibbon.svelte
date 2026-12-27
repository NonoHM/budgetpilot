<script lang="ts">
	import { on } from 'svelte/events';

	let { play = false }: { play?: boolean } = $props();
	const id = $props.id();
	// Drawn or cut short, it is over: a CSS animation starts again each time its element is shown.
	let over = $state(false);
	const end = () => (over = true);

	const DEPTH = 72;
	/** The ribbon's upper edge, fold by fold, edge to edge of the panel. */
	const FOLDS = [
		[0, 32],
		[82, 91],
		[136, 43],
		[224, 139],
		[262, 113],
		[316, 172],
		[370, 80],
		[448, 150]
	] as const;

	const faces = FOLDS.slice(1).map(([x, y], i) => {
		const [fromX, fromY] = FOLDS[i];
		return {
			fromX,
			width: x - fromX,
			path: `M${fromX} ${fromY}L${x} ${y}V${y + DEPTH}L${fromX} ${fromY + DEPTH}Z`,
			fill: i === FOLDS.length - 2 ? `url(#${id})` : y < fromY ? '#a3e635' : 'var(--color-zinc-950)'
		};
	});
</script>

<!--
	The month as the logo's ribbon: front faces going down, the lime back face coming up, and the days
	still ahead hatched, the app's sign for « not happened yet ». No amount and no scale: it is a
	drawing, not a chart. The whole column answers the pointer, so a lifted face never slips from under it.
-->
<svg
	viewBox="0 0 448 256"
	class={['block w-full', { draw: play && !over }]}
	onanimationend={end}
	{@attach (svg: SVGSVGElement) => on(svg, 'animationcancel', end)}
	aria-hidden="true"
>
	<defs>
		<pattern
			{id}
			width="5.5"
			height="5.5"
			patternUnits="userSpaceOnUse"
			patternTransform="rotate(25)"
		>
			<path d="M.5 0V5.5" stroke="var(--color-zinc-950)" stroke-opacity="0.5" />
		</pattern>
	</defs>
	{#each faces as face (face.fromX)}
		<g class="group">
			<rect x={face.fromX} width={face.width} height="256" fill="transparent" />
			<path
				d={face.path}
				fill={face.fill}
				class="transition-transform duration-300 ease-out motion-safe:group-hover:-translate-y-3"
			/>
		</g>
	{/each}
</svg>

<style>
	.draw {
		animation: draw 2.2s cubic-bezier(0.77, 0, 0.175, 1);
	}
	@keyframes draw {
		from {
			clip-path: inset(0 100% 0 0);
		}
		to {
			clip-path: inset(0);
		}
	}
</style>
