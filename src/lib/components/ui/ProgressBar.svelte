<script lang="ts" module>
	export type ProgressTone = 'ok' | 'warning' | 'danger' | 'neutral';

	const FILL: Record<ProgressTone, string> = {
		ok: 'bg-emerald-500',
		warning: 'bg-amber-500',
		danger: 'bg-rose-500',
		neutral: 'bg-zinc-800'
	};
</script>

<script lang="ts">
	import { widthClass } from '$lib/domain/widthClass';

	/**
	 * How much of a budget or a goal is used, with what is left hatched. The amounts are always
	 * written beside it, so it carries no name of its own.
	 */
	let {
		percent,
		tone,
		class: className = ''
	}: { percent: number; tone: ProgressTone; class?: string } = $props();
</script>

<div data-progress class="h-2 w-full overflow-hidden rounded-full track-remaining {className}">
	<div
		class="h-full rounded-full transition-[width] duration-300 {FILL[tone]} {widthClass(percent)}"
	></div>
</div>
