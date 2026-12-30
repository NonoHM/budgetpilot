<script lang="ts" generics="Value extends string | number">
	/**
	 * How long a chart looks back or ahead, as words with no pill (DESIGN.md « Charts sit on the
	 * page »): the chosen one in ink, the others grey, each 44 px high under a finger. One tab stop,
	 * then the arrows.
	 */
	let {
		label,
		options,
		value,
		onchoose
	}: {
		/** What the periods set, for a screen reader. */
		label: string;
		options: { value: Value; label: string }[];
		value: Value;
		onchoose: (value: Value) => void;
	} = $props();

	let group = $state<HTMLElement>();

	function handleKeydown(event: KeyboardEvent, index: number): void {
		if (event.altKey || event.metaKey || event.ctrlKey) return;
		const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
		if (step === undefined) return;
		event.preventDefault();
		const next = (index + step + options.length) % options.length;
		onchoose(options[next].value);
		group?.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
	}
</script>

<div bind:this={group} role="radiogroup" aria-label={label} class="flex items-center gap-1">
	{#each options as option, index (option.value)}
		<button
			type="button"
			role="radio"
			aria-checked={option.value === value}
			tabindex={option.value === value ? 0 : -1}
			onclick={() => onchoose(option.value)}
			onkeydown={(event) => handleKeydown(event, index)}
			class="min-h-11 min-w-11 rounded-full px-2 text-sm whitespace-nowrap tabular-nums transition-colors focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none {option.value ===
			value
				? 'font-semibold text-zinc-900'
				: 'font-medium text-zinc-500 hover:text-zinc-900'}"
		>
			{option.label}
		</button>
	{/each}
</div>
